/** Only synthetic in-memory storage; no runtime files or provider requests. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, writes: 0 }));
vi.mock('../storage', () => ({
  DATA_DIR: '/synthetic', dirs: {},
  readJson: async (file: string, fallback: unknown) => file.endsWith('settings.json') ? structuredClone(state.settings) : fallback,
  writeJsonAtomic: async (_file: string, value: Record<string, unknown>) => {
    state.settings = structuredClone(value); state.writes++;
  },
  listJsonFiles: async () => [], readBlob: async () => null, writeBlob: async () => {},
  sanitizeId: (id: string) => id, getSecret: async () => null, setSecret: async () => {}, listSecretKeys: async () => [],
}));
vi.mock('../retrieval/configuration', () => ({ configureEmbeddings: vi.fn(), embeddingProgress: vi.fn() }));
vi.mock('../providers/embeddingModels', () => ({ embeddingCatalog: vi.fn(), requireEmbeddingModel: vi.fn() }));

import { library, loadSettings } from '../routes/library';

beforeEach(() => { state.settings = {}; state.writes = 0; });

async function save(body: unknown) {
  const handle = (library as any).stack.find((s: any) => s.route?.path === '/settings'
    && s.route.methods.put).route.stack[0].handle;
  const result = { status: 200, body: null as any };
  const response = {
    status(n: number) { result.status = n; return this; },
    json(value: unknown) { result.body = value; return this; },
  };
  await handle({ body }, response, (e: unknown) => { throw e; });
  return result;
}

describe('Jev settings persistence', () => {
  it('defaults to disabled without opt-in or a write', async () => {
    expect((await loadSettings()).jevEnabled).toBe(false);
    expect(state.writes).toBe(0);
  });

  it.each([undefined, null, 'true', 1, {}, []])('normalizes malformed persisted opt-in (%j) to disabled', async value => {
    state.settings = { jevEnabled: value };
    expect((await loadSettings()).jevEnabled).toBe(false);
    expect(state.writes).toBe(0);
  });

  it('persists explicit enable and disable without changing the reply model', async () => {
    state.settings = { textConnection: { provider: 'openai', model: 'synthetic-reply-model' } };
    for (const jevEnabled of [true, false]) {
      const result = await save({ jevEnabled });
      expect(result.status).toBe(200);
      expect((await loadSettings()).jevEnabled).toBe(jevEnabled);
      expect(state.settings.textConnection).toEqual({ provider: 'openai', model: 'synthetic-reply-model' });
    }
    expect(state.writes).toBe(2);
  });

  it.each([null, 'true', 1, {}, []])('rejects nonboolean writes atomically (%j)', async jevEnabled => {
    state.settings = { jevEnabled: true, activePersonaId: 'original' };
    const result = await save({ jevEnabled, activePersonaId: 'replacement' });
    expect(result.status).toBe(400);
    expect(state.settings).toEqual({ jevEnabled: true, activePersonaId: 'original' });
    expect(state.writes).toBe(0);
  });

  it('preserves the opt-in when unrelated settings are saved concurrently', async () => {
    await Promise.all([save({ jevEnabled: true }), save({ activePersonaId: 'synthetic-persona' })]);
    expect(state.settings.jevEnabled).toBe(true);
    expect(state.settings.activePersonaId).toBe('synthetic-persona');
    expect(state.writes).toBe(2);
  });
});
