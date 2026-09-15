import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ lock: false, callbacks: [] as (() => void)[], read: [] as string[],
  instances: [] as any[], indexed: new Set<string>(), active: '', seen: [] as string[], fail: false }));
vi.mock('../vault', () => ({ vaultState: () => state.lock ? 'locked' : 'uninitialized', onVaultLock: (fn: () => void) => state.callbacks.push(fn) }));
vi.mock('node:fs/promises', () => ({ default: { opendir: async () => (async function* () {
  for (const name of ['one.jsonl', 'two.jsonl', 'skip.meta.json']) yield { name, isFile: () => true };
})() } }));
vi.mock('../storage', () => ({ dirs: { chats: '/synthetic' }, sanitizeId: (s: string) => s,
  readJsonl: async (file: string) => { state.read.push(file); return [{ id: 'm', ts: 1, text: 'Synthetic evidence.', controlledBy: 'human', speaker: { type: 'user', displayName: 'Writer' } }]; } }));
vi.mock('./remoteEmbeddings', () => ({ RemoteEmbeddings: class {
  error?: string;
  constructor(public config: any) { state.instances.push(this); }
  async prepare() { if (state.fail) { this.error = 'Synthetic policy refusal'; throw new Error(this.error); } }
  dispose() {}
} }));
vi.mock('./service', () => ({ disabledEmbedder: () => ({}), archiveRetrieval: {
  setEmbedder: vi.fn(), sourceRevision: () => 0, forget: async () => {},
  retrieve: async (id: string) => { state.active = id; state.seen.push(id); return { status: {
    incomplete: !state.indexed.has(id), indexedChunks: state.indexed.has(id) ? 1 : 0, totalChunks: 1,
  } }; },
  pump: async () => { state.indexed.add(state.active); },
} }));
import { configureEmbeddings, embeddingProgress } from './configuration';
beforeEach(() => {
  state.callbacks.forEach(fn => fn()); state.lock = false; state.read = []; state.instances = []; state.indexed.clear(); state.seen = []; state.fail = false;
  vi.useFakeTimers();
});
afterEach(() => { state.callbacks.forEach(fn => fn()); vi.useRealTimers(); });
describe('automatic embedding migration', () => {
  it('sweeps every canonical chat sequentially after a model change', async () => {
    configureEmbeddings({ provider: 'openrouter', model: 'test/a', revision: 1 });
    await vi.runAllTimersAsync();
    expect(embeddingProgress()).toMatchObject({ state: 'ready', completedChats: 2 });
    expect(state.read).toHaveLength(2); expect(state.seen).toEqual(['one', 'one', 'two', 'two']);
  });
  it('ignores stale settings and restarts on a newer revision', async () => {
    configureEmbeddings({ provider: 'openrouter', model: 'test/new', revision: 2 });
    configureEmbeddings({ provider: 'openrouter', model: 'test/old', revision: 1 });
    await vi.runAllTimersAsync();
    expect(embeddingProgress().model).toBe('test/new'); expect(state.instances).toHaveLength(1);
    configureEmbeddings({ provider: 'openrouter', model: 'test/latest', revision: 3 });
    await vi.runAllTimersAsync(); expect(embeddingProgress().model).toBe('test/latest');
  });
  it('reads no chats on a policy refusal and only retries explicitly', async () => {
    state.fail = true; const config = { provider: 'openrouter' as const, model: 'test/a', revision: 1 };
    configureEmbeddings(config); await vi.runAllTimersAsync();
    expect(embeddingProgress().state).toBe('blocked'); expect(state.read).toHaveLength(0);
    state.fail = false; configureEmbeddings(config); await vi.runAllTimersAsync(); expect(state.read).toHaveLength(0);
    configureEmbeddings(config, true); await vi.runAllTimersAsync(); expect(embeddingProgress().state).toBe('ready');
    expect(state.instances[1].config.revision).toBe(1);
  });
  it('stops before reading a transcript if locked while preparation is pending', async () => {
    configureEmbeddings({ provider: 'openrouter', model: 'test/a', revision: 1 });
    state.lock = true; state.callbacks.forEach(fn => fn()); await vi.runAllTimersAsync();
    expect(state.read).toHaveLength(0); expect(embeddingProgress().state).toBe('disabled');
  });
});
