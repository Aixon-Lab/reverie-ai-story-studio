import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JevRequest } from './jev';

const secrets = vi.hoisted(() => ({ getSecret: vi.fn() }));
vi.mock('../storage', () => ({ getSecret: secrets.getSecret }));
const request: JevRequest = {
  state: { message: 'Synthetic test conversation' },
  questions: { speaker: { type: 'choice', instructions: 'Choose the next speaker.', criteria: { a: 'Alice', b: 'Bob' } } },
};
const valid = () => ({
  answers: { speaker: { type: 'choice', choice: 'a', confidence: .8, probabilities: { a: .8, b: .2 } } },
  usage: { input_tokens: 42, cost: .0000042 },
});
const whitelist = () => ({ data: [{ model_id: 'typesafe/jev-1.13', tag: 'typesafe' }] });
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

describe('Jev provider safety and fallback', () => {
  it('accounts for reported cost even when the billed answer is unusable', async () => {
    mockNetwork({ answers: {}, usage: { input_tokens: 42, cost: .0000042 } });
    const { decideJev, getJevStatus } = await import('./jev');
    expect(await decideJev({ jevEnabled: true }, request)).toBeNull();
    expect(getJevStatus()).toMatchObject({ state: 'unavailable', failures: 1, requests: 1, inputTokens: 42, cost: .0000042 });
  });
  it('isolates synthetic evaluation credentials, cooldowns and counters from the application', async () => {
    const network = mockNetwork();
    const { createJevClient, getJevStatus } = await import('./jev');
    const unavailable = createJevClient(async () => null);
    const evaluation = createJevClient(async () => 'explicit-synthetic-evaluation-key');
    expect(await unavailable.decide({ jevEnabled: true }, request)).toBeNull();
    expect(await evaluation.decide({ jevEnabled: true }, request)).toMatchObject({ answers: valid().answers });
    expect(secrets.getSecret).not.toHaveBeenCalled();
    expect(getJevStatus()).toMatchObject({ state: 'idle', requests: 0, failures: 0 });
    expect(evaluation.getStatus()).toMatchObject({ state: 'ready', requests: 1, failures: 0 });
    expect(unavailable.getStatus()).toMatchObject({ state: 'unavailable', requests: 0, failures: 1 });
    expect(network.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer explicit-synthetic-evaluation-key' });
  });
  it('checks ZDR eligibility before sending state and uses the real ZDR transport', async () => {
    const network = mockNetwork();
    const { decideJev, getJevStatus } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toMatchObject({ answers: valid().answers });
    expect(network).toHaveBeenCalledTimes(2);
    expect(String(network.mock.calls[0][0])).toContain('/endpoints/zdr');
    expect(network.mock.calls[0][1]?.body).toBeUndefined();
    const [url, init] = network.mock.calls[1];
    expect(String(url)).toBe('https://openrouter.ai/api/v1/systemone');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'typesafe/jev-1.13', state: request.state,
      provider: { zdr: true, data_collection: 'deny', only: ['typesafe'], allow_fallbacks: false },
    });
    expect(getJevStatus()).toMatchObject({ state: 'ready', requests: 1, failures: 0, inputTokens: 42, cost: .0000042 });
    await decideJev({ jevEnabled: true }, request);
    expect(network).toHaveBeenCalledTimes(3); // successful policy cache avoids redundant metadata requests
  });

  it.each([{}, { jevEnabled: false }, { jevEnabled: 'true' }])('does nothing without explicit opt-in (%j)', async settings => {
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    await expect(decideJev(settings as { jevEnabled?: boolean }, request)).resolves.toBeNull();
    expect(secrets.getSecret).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    { data: [] }, {}, { data: [{ model_id: 'another-model', tag: 'typesafe' }] },
    { data: [{ model_id: 'typesafe/jev-1.13', tag: 'unverified' }] },
  ])('sends no state when whitelist does not identify the exact route (%j)', async policy => {
    const network = mockNetwork(valid(), policy);
    const { decideJev, getJevStatus } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(1);
    expect(getJevStatus()).toMatchObject({ state: 'unavailable', requests: 0, failures: 1 });
  });

  it('does not issue requests when the saved key is missing', async () => {
    secrets.getSecret.mockResolvedValue(null);
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('refreshes expired policy evidence and sends no state when that refresh fails', async () => {
    vi.useFakeTimers();
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, request)).resolves.not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_001);
    network.mockImplementation(async () => new Response('', { status: 503 }));
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(3);
    expect(String(network.mock.calls[2][0])).toContain('/endpoints/zdr');
  });

  it('rejects oversized and unserializable inputs before key or network access', async () => {
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    for (const state of ['x'.repeat(24_001), '😀'.repeat(6_001), cycle]) {
      await expect(decideJev({ jevEnabled: true }, { ...request, state })).resolves.toBeNull();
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
    const { decideJev } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, bad as unknown as JevRequest)).resolves.toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('does not allow runtime request fields to override the fixed model', async () => {
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    await decideJev({ jevEnabled: true }, { ...request, model: 'unapproved/model' } as JevRequest);
    const post = network.mock.calls.find(([, init]) => init?.method === 'POST');
    if (post) expect(JSON.parse(String(post[1]?.body)).model).toBe('typesafe/jev-1.13');
  });

  it('times out stalled inference and suppresses repeated requests during cooldown', async () => {
    vi.useFakeTimers();
    const network = vi.fn((url: string | URL, init?: RequestInit) => String(url).endsWith('/endpoints/zdr')
      ? Promise.resolve(Response.json(whitelist())) : pendingUntilAbort(init));
    vi.stubGlobal('fetch', network);
    const { decideJev, getJevStatus } = await import('./jev');
    const pending = decideJev({ jevEnabled: true }, request);
    await vi.advanceTimersByTimeAsync(2501);
    await expect(pending).resolves.toBeNull();
    expect(getJevStatus()).toMatchObject({ state: 'unavailable', failures: 1 });
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(network).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    network.mockImplementation(async () => Response.json(valid()));
    await expect(decideJev({ jevEnabled: true }, request)).resolves.not.toBeNull();
  });

  it('caps in-flight calls and treats caller cancellation without a global cooldown', async () => {
    vi.useFakeTimers();
    const network = vi.fn((url: string | URL, init?: RequestInit) => String(url).endsWith('/endpoints/zdr')
      ? Promise.resolve(Response.json(whitelist())) : pendingUntilAbort(init));
    vi.stubGlobal('fetch', network);
    const { decideJev, getJevStatus } = await import('./jev');
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const pending = controllers.map(c => decideJev({ jevEnabled: true }, request, { signal: c.signal }));
    await vi.advanceTimersByTimeAsync(0);
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(secrets.getSecret).toHaveBeenCalledTimes(4);
    controllers.forEach(c => c.abort());
    expect(await Promise.all(pending)).toEqual([null, null, null, null]);
    expect(getJevStatus().failures).toBe(0);
    network.mockImplementation(async () => Response.json(valid()));
    await expect(decideJev({ jevEnabled: true }, request)).resolves.not.toBeNull();
  });

  it('does not access credentials for an already-cancelled caller', async () => {
    const network = mockNetwork();
    const { decideJev } = await import('./jev');
    const controller = new AbortController(); controller.abort();
    await expect(decideJev({ jevEnabled: true }, request, { signal: controller.signal })).resolves.toBeNull();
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
    const { decideJev, getJevStatus } = await import('./jev');
    const controller = new AbortController();
    const first = decideJev({ jevEnabled: true }, request, { signal: controller.signal });
    await started;
    const second = decideJev({ jevEnabled: true }, request);
    controller.abort();
    await expect(first).resolves.toBeNull();
    expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
    finishPolicy(Response.json(whitelist()));
    await expect(second).resolves.not.toBeNull();
    expect(getJevStatus()).toMatchObject({ state: 'ready', failures: 0, requests: 1 });
    await expect(decideJev({ jevEnabled: true }, request)).resolves.not.toBeNull();
    expect(network).toHaveBeenCalledTimes(3); // one policy GET, two inference POSTs
  });

  it('falls back after malformed provider output without retaining it in status', async () => {
    mockNetwork({ answers: { private: 'untrusted synthetic text' } });
    const { decideJev, getJevStatus } = await import('./jev');
    await expect(decideJev({ jevEnabled: true }, request)).resolves.toBeNull();
    expect(getJevStatus()).toMatchObject({ state: 'unavailable', failures: 1 });
    expect(JSON.stringify(getJevStatus())).not.toContain('untrusted');
  });
});

describe('Jev answer validation', () => {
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
    const { validateJevAnswers } = await import('./jev');
    expect(validateJevAnswers(raw, request.questions)).toBeNull();
  });

  it('accepts bounded noul scores and rejects wrong answer types or unbounded values', async () => {
    const { validateJevAnswers } = await import('./jev');
    const questions = { scan: { type: 'noul' as const, instructions: 'Is a scan needed?' } };
    for (const noul of [0, .5, 1]) {
      expect(validateJevAnswers({ answers: { scan: { type: 'noul', noul } } }, questions)).not.toBeNull();
    }
    for (const noul of [-.1, 1.1, NaN, Infinity, '0.5', null]) {
      expect(validateJevAnswers({ answers: { scan: { type: 'noul', noul } } }, questions)).toBeNull();
    }
    expect(validateJevAnswers({ answers: { scan: { type: 'choice', noul: .5 } } }, questions)).toBeNull();
  });
});
