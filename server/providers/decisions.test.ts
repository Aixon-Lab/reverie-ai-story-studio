import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionRequest } from './decisions';

const secrets = vi.hoisted(() => ({ getSecret: vi.fn() }));
vi.mock('../storage', () => ({ getSecret: secrets.getSecret }));
const request: DecisionRequest = {
  state: { message: 'Synthetic test conversation' },
  questions: { speaker: { type: 'choice', instructions: 'Choose the next speaker.', criteria: { a: 'Alice', b: 'Bob' } } },
};
const valid = () => ({
  answers: { speaker: { type: 'choice', choice: 'a', confidence: .8, probabilities: { a: .8, b: .2 } } },
  usage: { input_tokens: 42, cost: .0000042 },
});
const whitelist = () => ({ data: [{ model_id: 'cloudflare/clef', tag: 'primeintellect', context_length: 16384 }] });
function mockNetwork(answer: unknown = valid(), policy: unknown = whitelist()) {
  const network = vi.fn(async (url: string | URL, _init?: RequestInit) =>
    Response.json(String(url).endsWith('/endpoints/zdr') ? policy : answer));
  vi.stubGlobal('fetch', network);
  return network;
}
function pendingUntilAbort(init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    if (init?.signal?.aborted) { reject(new Error('aborted')); return; }
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

beforeEach(() => { vi.resetModules(); secrets.getSecret.mockReset().mockResolvedValue('synthetic-test-key'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Decision provider safety and fallback', () => {
  it('accounts for reported cost even when the billed answer is unusable', async () => {
    mockNetwork({ answers: {}, usage: { input_tokens: 42, cost: .0000042 } });
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    expect(await requestDecision({ decisionsEnabled: true }, request)).toBeNull();
    expect(getDecisionStatus()).toMatchObject({ state: 'unavailable', failures: 1, requests: 1, inputTokens: 42, cost: .0000042 });
  });
  it('isolates synthetic evaluation credentials, cooldowns and counters from the application', async () => {
    const network = mockNetwork();
    const { createDecisionClient, getDecisionStatus } = await import('./decisions');
    const unavailable = createDecisionClient(async () => null);
    const evaluation = createDecisionClient(async () => 'explicit-synthetic-evaluation-key');
    expect(await unavailable.decide({ decisionsEnabled: true }, request)).toBeNull();
    expect(await evaluation.decide({ decisionsEnabled: true }, request)).toMatchObject({ answers: valid().answers });
    expect(secrets.getSecret).not.toHaveBeenCalled();
    expect(getDecisionStatus()).toMatchObject({ state: 'idle', requests: 0, failures: 0 });
    expect(evaluation.getStatus()).toMatchObject({ state: 'ready', requests: 1, failures: 0 });
    expect(unavailable.getStatus()).toMatchObject({ state: 'unavailable', requests: 0, failures: 1 });
    expect(network.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer explicit-synthetic-evaluation-key' });
  });
  it('checks ZDR eligibility before sending state and uses the real ZDR transport', async () => {
    const network = mockNetwork();
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toMatchObject({ answers: valid().answers });
    expect(network).toHaveBeenCalledTimes(2);
    expect(String(network.mock.calls[0][0])).toContain('/endpoints/zdr');
    expect(network.mock.calls[0][1]?.body).toBeUndefined();
    const [url, init] = network.mock.calls[1];
    expect(String(url)).toBe('https://openrouter.ai/api/alpha/decisions');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'cloudflare/clef', state: request.state,
      provider: { zdr: true, data_collection: 'deny', only: ['primeintellect'], allow_fallbacks: false },
    });
    expect(getDecisionStatus()).toMatchObject({ state: 'ready', requests: 1, failures: 0, inputTokens: 42, cost: .0000042 });
    await requestDecision({ decisionsEnabled: true }, request);
    expect(network).toHaveBeenCalledTimes(3); // successful policy cache avoids redundant metadata requests
  });

  it.each([{}, { decisionsEnabled: false }, { decisionsEnabled: 'true' }])('does nothing without explicit opt-in (%j)', async settings => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await expect(requestDecision(settings as { decisionsEnabled?: boolean }, request)).resolves.toBeNull();
    expect(secrets.getSecret).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    { data: [] }, {}, { data: [{ model_id: 'another-model', tag: 'typesafe' }] },
    { data: [{ model_id: 'cloudflare/clef', tag: 'not a valid tag!' }] },
  ])('sends no state when whitelist does not identify the exact route (%j)', async policy => {
    const network = mockNetwork(valid(), policy);
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(1);
    expect(getDecisionStatus()).toMatchObject({ state: 'unavailable', requests: 0, failures: 1 });
  });

  it('does not issue requests when the saved key is missing', async () => {
    secrets.getSecret.mockResolvedValue(null);
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('refreshes expired policy evidence and sends no state when that refresh fails', async () => {
    vi.useFakeTimers();
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_001);
    network.mockImplementation(async () => new Response('', { status: 503 }));
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(3);
    expect(String(network.mock.calls[2][0])).toContain('/endpoints/zdr');
  });

  it('rejects oversized and unserializable inputs before key or network access', async () => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    for (const state of ['x'.repeat(24_001), '😀'.repeat(6_001), cycle]) {
      await expect(requestDecision({ decisionsEnabled: true }, { ...request, state })).resolves.toBeNull();
    }
    expect(secrets.getSecret).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    { state: {}, questions: null },
    { state: {}, questions: { broken: null } },
    { state: {}, questions: { broken: { type: 'choice', instructions: 'Choose.', criteria: null } } },
    { state: {}, questions: { broken: { type: 'choice', instructions: 123, criteria: { a: 'A', b: 'B' } } } },
  ])('fails closed for malformed runtime request (%j)', async bad => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, bad as unknown as DecisionRequest)).resolves.toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('does not allow runtime request fields to override the fixed model', async () => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await requestDecision({ decisionsEnabled: true }, { ...request, model: 'unapproved/model' } as DecisionRequest);
    const post = network.mock.calls.find(([, init]) => init?.method === 'POST');
    if (post) expect(JSON.parse(String(post[1]?.body)).model).toBe('cloudflare/clef');
  });

  it('times out stalled inference and suppresses repeated requests during cooldown', async () => {
    vi.useFakeTimers();
    const network = vi.fn((url: string | URL, init?: RequestInit) => String(url).endsWith('/endpoints/zdr')
      ? Promise.resolve(Response.json(whitelist())) : pendingUntilAbort(init));
    vi.stubGlobal('fetch', network);
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    const pending = requestDecision({ decisionsEnabled: true }, request);
    await vi.advanceTimersByTimeAsync(4001);
    await expect(pending).resolves.toBeNull();
    expect(getDecisionStatus()).toMatchObject({ state: 'unavailable', failures: 1 });
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    network.mockImplementation(async () => Response.json(valid()));
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.not.toBeNull();
  });

  it('caps in-flight calls and treats caller cancellation without a global cooldown', async () => {
    vi.useFakeTimers();
    const network = vi.fn((url: string | URL, init?: RequestInit) => String(url).endsWith('/endpoints/zdr')
      ? Promise.resolve(Response.json(whitelist())) : pendingUntilAbort(init));
    vi.stubGlobal('fetch', network);
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const pending = controllers.map(c => requestDecision({ decisionsEnabled: true }, request, { signal: c.signal }));
    await vi.advanceTimersByTimeAsync(0);
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(secrets.getSecret).toHaveBeenCalledTimes(4);
    controllers.forEach(c => c.abort());
    expect(await Promise.all(pending)).toEqual([null, null, null, null]);
    expect(getDecisionStatus().failures).toBe(0);
    network.mockImplementation(async () => Response.json(valid()));
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.not.toBeNull();
  });

  it('does not access credentials for an already-cancelled caller', async () => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    const controller = new AbortController(); controller.abort();
    await expect(requestDecision({ decisionsEnabled: true }, request, { signal: controller.signal })).resolves.toBeNull();
    expect(network).not.toHaveBeenCalled(); expect(secrets.getSecret).not.toHaveBeenCalled();
  });

  it('isolates caller cancellation while sharing an unfinished policy check', async () => {
    let finishPolicy!: (response: Response) => void;
    let policyStarted!: () => void;
    const started = new Promise<void>(resolve => { policyStarted = resolve; });
    const network = vi.fn((url: string | URL, init?: RequestInit) => {
      if (!String(url).endsWith('/endpoints/zdr')) return Promise.resolve(Response.json(valid()));
      policyStarted();
      return new Promise<Response>((resolve, reject) => {
        finishPolicy = resolve;
        init?.signal?.addEventListener('abort', () => reject(new Error('metadata aborted')), { once: true });
      });
    });
    vi.stubGlobal('fetch', network);
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    const controller = new AbortController();
    const first = requestDecision({ decisionsEnabled: true }, request, { signal: controller.signal });
    await started;
    const second = requestDecision({ decisionsEnabled: true }, request);
    controller.abort();
    await expect(first).resolves.toBeNull();
    expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
    finishPolicy(Response.json(whitelist()));
    await expect(second).resolves.not.toBeNull();
    expect(getDecisionStatus()).toMatchObject({ state: 'ready', failures: 0, requests: 1 });
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.not.toBeNull();
    expect(network).toHaveBeenCalledTimes(3); // one policy GET, two inference POSTs
  });

  it('falls back after malformed provider output without retaining it in status', async () => {
    mockNetwork({ answers: { private: 'untrusted synthetic text' } });
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.toBeNull();
    expect(getDecisionStatus()).toMatchObject({ state: 'unavailable', failures: 1 });
    expect(JSON.stringify(getDecisionStatus())).not.toContain('untrusted');
  });
});

describe('Decision answer validation', () => {
  it.each([
    null, [], {}, { answers: [] }, { answers: { speaker: null } },
    { answers: { speaker: { ...valid().answers.speaker, choice: 'unknown' } } },
    { answers: { speaker: { ...valid().answers.speaker, confidence: NaN } } },
    { answers: { speaker: { ...valid().answers.speaker, confidence: 2 } } },
    { answers: { speaker: { ...valid().answers.speaker, probabilities: { a: .2, b: .8 } } } },
    { answers: { speaker: { ...valid().answers.speaker, probabilities: { a: .2, b: .2 } } } },
    { answers: { speaker: { ...valid().answers.speaker, probabilities: { a: 1 } } } },
    { answers: { speaker: { ...valid().answers.speaker, probabilities: { a: .8, b: .2, extra: 0 } } } },
    { answers: { speaker: { ...valid().answers.speaker, probabilities: { a: 1.2, b: -.2 } } } },
  ])('rejects malformed answer shape or distribution (%j)', async raw => {
    const { validateDecisionAnswers } = await import('./decisions');
    expect(validateDecisionAnswers(raw, request.questions)).toBeNull();
  });

  it('accepts bounded noul scores and rejects wrong answer types or unbounded values', async () => {
    const { validateDecisionAnswers } = await import('./decisions');
    const questions = { scan: { type: 'noul' as const, instructions: 'Is a scan needed?' } };
    for (const noul of [0, .5, 1]) {
      expect(validateDecisionAnswers({ answers: { scan: { type: 'noul', noul } } }, questions)).not.toBeNull();
    }
    for (const noul of [-.1, 1.1, NaN, Infinity, '0.5', null]) {
      expect(validateDecisionAnswers({ answers: { scan: { type: 'noul', noul } } }, questions)).toBeNull();
    }
    expect(validateDecisionAnswers({ answers: { scan: { type: 'choice', noul: .5 } } }, questions)).toBeNull();
  });
});

describe('Clef contract', () => {
  it('pins to every ZDR-listed route for the chosen model and ignores routes the inventory does not list', async () => {
    const network = mockNetwork(valid(), { data: [
      { model_id: 'cloudflare/clef-flash', tag: 'primeintellect', context_length: 16384 },
      { model_id: 'cloudflare/clef-flash', tag: 'other-zdr', context_length: 32768 },
      { model_id: 'cloudflare/clef', tag: 'primeintellect', context_length: 16384 },
    ] });
    const { requestDecision } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true, decisionModel: 'cloudflare/clef-flash' }, request)).resolves.not.toBeNull();
    const body = JSON.parse(String(network.mock.calls[1][1]?.body));
    expect(body.model).toBe('cloudflare/clef-flash');
    expect(body.provider).toMatchObject({ zdr: true, data_collection: 'deny', only: ['primeintellect', 'other-zdr'], allow_fallbacks: true });
  });

  it('falls back to Clef for an unknown decision model id instead of sending it', async () => {
    const network = mockNetwork();
    const { requestDecision } = await import('./decisions');
    await requestDecision({ decisionsEnabled: true, decisionModel: 'someone/else' }, request);
    expect(JSON.parse(String(network.mock.calls[1][1]?.body)).model).toBe('cloudflare/clef');
  });

  it('sizes requests to the smallest eligible context and treats an oversized one as no outage', async () => {
    const network = mockNetwork(valid(), { data: [{ model_id: 'cloudflare/clef', tag: 'primeintellect', context_length: 4000 }] });
    const { requestDecision, getDecisionStatus } = await import('./decisions');
    await expect(requestDecision({ decisionsEnabled: true }, { ...request, state: 'x'.repeat(7000) })).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(1); // policy only — no state sent
    expect(getDecisionStatus()).toMatchObject({ state: 'idle', failures: 0 });
    await expect(requestDecision({ decisionsEnabled: true }, request)).resolves.not.toBeNull();
  });

  it('derives confidence from the distribution when the provider omits it', async () => {
    mockNetwork({ answers: { speaker: { type: 'choice', choice: 'a', probabilities: { a: .9, b: .1 } } } });
    const { requestDecision } = await import('./decisions');
    const result = await requestDecision({ decisionsEnabled: true }, request);
    const answer = result?.answers.speaker;
    expect(answer?.type === 'choice' && answer.confidence).toBeGreaterThan(.5);
    expect(answer?.type === 'choice' && answer.confidence).toBeLessThan(1);
  });

  it('validates ordered score answers', async () => {
    const { validateDecisionAnswers } = await import('./decisions');
    const questions = { heat: { type: 'score' as const, instructions: 'How charged?', criteria: ['calm', 'warm', 'hot'] } };
    expect(validateDecisionAnswers({ answers: { heat: { type: 'score', score: 1.6, probabilities: { 0: .1, 1: .2, 2: .7 } } } }, questions))
      .toMatchObject({ answers: { heat: { type: 'score', score: 1.6, probabilities: [.1, .2, .7] } } });
    for (const bad of [
      { type: 'score', score: 3, probabilities: { 0: .1, 1: .2, 2: .7 } },
      { type: 'score', score: 1, probabilities: { 0: .5, 1: .2, 2: .7 } },
      { type: 'score', score: 1, probabilities: { 0: .5, 1: .5 } },
      { type: 'score', score: 1 },
    ]) expect(validateDecisionAnswers({ answers: { heat: bad } }, questions)).toBeNull();
  });
});

describe('decision gates', () => {
  it('requires probability, concentration and a clear lead', async () => {
    const { decisive } = await import('../decisions/gates');
    const choice = (p: Record<string, number>, confidence = .9) => ({ type: 'choice' as const, choice: Object.keys(p)[0], confidence, probabilities: p });
    expect(decisive(choice({ a: .9, b: .1 }))).toBe(true);
    expect(decisive(choice({ a: .76, b: .24 }))).toBe(true);
    expect(decisive(choice({ a: .74, b: .26 }))).toBe(false);
    expect(decisive(choice({ a: .9, b: .1 }, .3))).toBe(false);
    expect(decisive(choice({ a: .6, b: .4 }), .5, .35)).toBe(false); // likely but not clearly ahead
    expect(decisive({ type: 'noul', noul: .99 })).toBe(false);
    expect(decisive(undefined)).toBe(false);
  });
});
