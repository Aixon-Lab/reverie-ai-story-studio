import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesEmbeddingModel, RemoteEmbeddings } from './remoteEmbeddings';
import { getSecret } from '../storage';
import { withinRecallBudget, RetrievalWaitExpired } from './deadline';
const state = vi.hoisted(() => ({ key: 'synthetic-key', allowed: true, canonical: 'test/embed-v1', providers: ['safe/zdr'], checks: 0 }));
vi.mock('../storage', () => ({ getSecret: vi.fn(async () => state.key) }));
vi.mock('../providers/embeddingModels', () => ({ requireEmbeddingModel: async () => {
  state.checks++;
  if (!state.allowed) throw new Error('unverified');
  return { id: 'test/embed', canonical: state.canonical, providers: state.providers, contextTokens: 512 };
} }));
const engines: RemoteEmbeddings[] = [];
let calls: { url: string; init: RequestInit; body: any }[];
let answer: ((body: any) => Response | Promise<Response>) | undefined;
const response = (body: any, size = 3) => Response.json({ model: body.model,
  data: body.input.map((_: string, index: number) => ({ index, embedding: Array.from({ length: size }, (_, i) => i === 0 ? 1 : 0) })) });
const create = () => { const e = new RemoteEmbeddings({ provider: 'openrouter', model: 'test/embed', revision: 1 }); engines.push(e); return e; };
beforeEach(() => {
  state.key = 'synthetic-key'; state.allowed = true; state.canonical = 'test/embed-v1'; state.providers = ['safe/zdr']; state.checks = 0;
  calls = []; answer = undefined;
  vi.mocked(getSecret).mockClear();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string); calls.push({ url, init, body });
    return answer ? answer(body) : response(body);
  }));
});
afterEach(() => { engines.splice(0).forEach(e => e.dispose()); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('remote embedding privacy and compatibility', () => {
  it('lets a slow query finish and cache without cancelling it at the recall wait limit', async () => {
    const e = create(); await e.prepare(); vi.useFakeTimers();
    let complete!: (response: Response) => void;
    answer = () => new Promise(resolve => { complete = resolve; });
    const work = e.embed(['slow query'], 'query');
    const wait = expect(withinRecallBudget(work, 100)).rejects.toBeInstanceOf(RetrievalWaitExpired);
    await vi.advanceTimersByTimeAsync(101); await wait;
    expect(e.state).toBe('ready'); expect(e.error).toBeUndefined();
    expect(calls[1].init.signal?.aborted).toBe(false);
    complete(response(calls[1].body)); await work;
    await e.embed(['slow query'], 'query'); expect(calls).toHaveLength(2);
  });
  it('still latches a real network failure after the caller stopped waiting', async () => {
    const e = create(); await e.prepare(); vi.useFakeTimers();
    let fail!: (error: Error) => void;
    answer = () => new Promise((_resolve, reject) => { fail = reject; });
    const work = e.embed(['slow query'], 'query');
    const wait = expect(withinRecallBudget(work, 100)).rejects.toBeInstanceOf(RetrievalWaitExpired);
    await vi.advanceTimersByTimeAsync(101); await wait;
    const failed = expect(work).rejects.toThrow('connection failed'); fail(new Error('synthetic connection failure')); await failed;
    expect(e.state).toBe('unavailable');
    await expect(e.embed(['another query'], 'query')).rejects.toThrow(); expect(calls).toHaveLength(2);
  });
  it('forces ZDR, denies collection, pins a verified route and disables fallback on probe and text', async () => {
    const e = create(); await e.embed(['Synthetic archive evidence.'], 'passage');
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.url).toBe('https://openrouter.ai/api/v1/embeddings');
      expect(c.body.provider).toEqual({ zdr: true, data_collection: 'deny', only: ['safe/zdr'], allow_fallbacks: false });
      expect(c.init.redirect).toBe('error');
      expect(c.init.headers).toMatchObject({ Authorization: 'Bearer synthetic-key' });
      expect(c.body.plugins).toBeUndefined();
    }
    expect(e.dimensions).toBe(3);
    expect(vi.mocked(getSecret).mock.calls.every(([key]) => key === 'text.openrouter.apiKey')).toBe(true);
    expect(e.identity).toContain('test/embed-v1');
    expect(state.checks).toBeGreaterThanOrEqual(3);
  });
  it.each(['TEST/EMBED', 'embed', 'test/embed-v1', undefined, null])('accepts the same routed model with provider echo %s', async model => {
    answer = body => Response.json({ model, data: body.input.map((_: string, index: number) => ({ index, embedding: [1, 0, 0] })) });
    const e = create(); await expect(e.embed(['Synthetic evidence'], 'passage')).resolves.toEqual([[1, 0, 0]]);
    expect(e.error).toBeUndefined();
  });
  it('accepts catalog-published upstream aliases without admitting a different model size/version', () => {
    const model = { id: 'baai/bge-large-en-v1.5', canonical: 'baai/bge-large-en-v1.5-20251117', aliases: ['BAAI/bge-large-en-v1.5'] } as any;
    expect(matchesEmbeddingModel('BAAI/bge-large-en-v1.5', model)).toBe(true);
    expect(matchesEmbeddingModel('bge-large-en-v1.5', model)).toBe(true);
    for (const wrong of ['other/bge-large-en-v1.5', 'bge-base-en-v1.5', 'bge-large-en-v1', '', 1])
      expect(matchesEmbeddingModel(wrong, model)).toBe(false);
  });
  it('accepts ordered responses without indices and preserves their order', async () => {
    const e = create(); await e.prepare();
    answer = () => Response.json({ model: 'embed', data: [{ embedding: [0, 1, 0] }, { embedding: [1, 0, 0] }] });
    await expect(e.embed(['first', 'second'], 'passage')).resolves.toEqual([[0, 1, 0], [1, 0, 0]]);
  });
  it('rejects ambiguous batches mixing indexed and unindexed rows', async () => {
    const e = create(); await e.prepare();
    answer = () => Response.json({ model: 'embed', data: [{ index: 1, embedding: [0, 1, 0] }, { embedding: [1, 0, 0] }] });
    await expect(e.embed(['first', 'second'], 'passage')).rejects.toThrow('indices');
  });
  it.each(['policy', 'key'])('sends no text when %s cannot be verified', async reason => {
    if (reason === 'policy') state.allowed = false; else state.key = '';
    const e = create(); await expect(e.embed(['private synthetic'], 'query')).rejects.toThrow();
    expect(calls).toHaveLength(0); expect(e.state).toBe('unavailable');
    state.allowed = true; state.key = 'fixed';
    await expect(e.embed(['private synthetic'], 'query')).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
  it.each(['canonical', 'endpoint', 'policy'])('stops before a POST when the %s changes', async reason => {
    const e = create(); await e.prepare();
    if (reason === 'canonical') state.canonical = 'test/embed-v2';
    if (reason === 'endpoint') state.providers = ['different'];
    if (reason === 'policy') state.allowed = false;
    await expect(e.embed(['Synthetic archive'], 'passage')).rejects.toThrow();
    expect(calls).toHaveLength(1); expect(e.state).toBe('unavailable');
  });
  it.each([400, 401, 402, 403, 404, 429, 500, 503])('latches HTTP %i without retries or permissive fallback', async status => {
    const e = create(); await e.prepare();
    answer = () => Response.json({ error: 'synthetic failure' }, { status });
    await expect(e.embed(['one'], 'query')).rejects.toThrow();
    await expect(e.embed(['two'], 'query')).rejects.toThrow();
    expect(calls).toHaveLength(2); expect(e.error).toBeTruthy();
  });
  it('does not echo a raw privacy refusal or source text', async () => {
    answer = () => Response.json({ error: 'No endpoints found matching your data policy SECRET_SOURCE' }, { status: 404 });
    const e = create(); await expect(e.prepare()).rejects.toThrow();
    expect(e.error).not.toContain('SECRET_SOURCE'); expect(calls).toHaveLength(1);
  });
  it.each(['dimensions', 'duplicate', 'missing', 'model', 'zero', 'overflow', 'non-number'])('rejects %s corruption', async corruption => {
    const e = create(); await e.prepare();
    answer = body => {
      const result: any = { model: body.model, data: body.input.map((_: string, index: number) => ({ index, embedding: [1, 0, 0] })) };
      if (corruption === 'dimensions') result.data[0].embedding.push(0);
      if (corruption === 'duplicate') result.data[1].index = 0;
      if (corruption === 'missing') result.data.pop();
      if (corruption === 'model') result.model = 'other/model';
      if (corruption === 'zero') result.data[0].embedding = [0, 0, 0];
      if (corruption === 'overflow') result.data[0].embedding = [1e308, 1e308, 0];
      if (corruption === 'non-number') result.data[0].embedding = ['1', 0, 0];
      return Response.json(result);
    };
    await expect(e.embed(['one', 'two'], 'passage')).rejects.toThrow();
    expect(e.error).toBeTruthy();
  });
  it('restores provider result ordering and caches bounded vectors', async () => {
    const e = create(); await e.prepare();
    answer = body => Response.json({ model: body.model, data: [{ index: 1, embedding: [0, 2, 0] }, { index: 0, embedding: [3, 0, 0] }] });
    expect(await e.embed(['one', 'two'], 'passage')).toEqual([[1, 0, 0], [0, 1, 0]]);
    await e.embed(['two', 'one'], 'passage'); expect(calls).toHaveLength(2);
  });
  it('coalesces concurrent preparation', async () => {
    const e = create(); await Promise.all([e.prepare(), e.prepare()]); expect(calls).toHaveLength(1);
  });
  it('bounds concurrency without latching a normal busy queue as a failure', async () => {
    const e = create(); await e.prepare();
    const finish: (() => void)[] = [];
    answer = body => new Promise(resolve => { finish.push(() => resolve(response(body))); });
    const first = e.embed(['first'], 'query'); const second = e.embed(['second'], 'query');
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    await expect(e.embed(['third'], 'passage')).rejects.toThrow('queue busy');
    expect(e.error).toBeUndefined(); finish.forEach(fn => fn()); await Promise.all([first, second]);
    expect(e.state).toBe('ready');
  });
  it('aborts in-flight requests and rejects late results after disposal', async () => {
    const e = create(); await e.prepare();
    let resolve!: (r: Response) => void;
    answer = () => new Promise(r => { resolve = r; });
    const pending = e.embed(['late'], 'passage');
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    e.dispose(); expect(calls[1].init.signal?.aborted).toBe(true);
    resolve(response(calls[1].body)); await expect(pending).rejects.toThrow();
  });
  it('stops on transport failure without echoing secrets', async () => {
    const e = create(); await e.prepare(); answer = () => { throw new Error('SECRET transport'); };
    await expect(e.embed(['one'], 'query')).rejects.toThrow(); expect(e.error).not.toContain('SECRET');
  });
});
