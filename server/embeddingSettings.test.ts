/** Route contract tests: all runtime storage and background work are mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ settings: {} as any, writes: 0, allowed: true, configurations: [] as any[] }));
vi.mock('./storage', () => ({ DATA_DIR: '/synthetic', dirs: {},
  readJson: async (file: string, fallback: unknown) => file.endsWith('settings.json') ? structuredClone(state.settings) : fallback,
  writeJsonAtomic: async (_file: string, value: unknown) => { state.settings = structuredClone(value); state.writes++; },
  listJsonFiles: async () => [], readBlob: async () => null, writeBlob: async () => {},
  sanitizeId: (id: string) => id, getSecret: async () => null, setSecret: async () => {}, listSecretKeys: async () => [],
}));
vi.mock('./retrieval/configuration', () => ({
  configureEmbeddings: (config: unknown) => state.configurations.push(config),
  embeddingProgress: () => ({ state: 'ready' }),
}));
vi.mock('./providers/embeddingModels', () => ({ embeddingCatalog: async () => [], requireEmbeddingModel: async () => {
  if (!state.allowed) throw new Error('unverified'); return {};
} }));
import { library } from './routes/library';
beforeEach(() => {
  state.settings = { embedding: { provider: 'openrouter', model: 'test/a', revision: 5 } };
  state.writes = 0; state.allowed = true; state.configurations = [];
});
async function request(route: string, body: unknown = {}, method = 'post') {
  const handle = (library as any).stack.find((s: any) => s.route?.path === route && s.route.methods[method]).route.stack[0].handle;
  const result = { status: 200, body: null as any };
  const response = { status(n: number) { result.status = n; return this; }, json(value: unknown) { result.body = value; return this; } };
  await handle({ body }, response, (e: unknown) => { throw e; }); return result;
}
describe('embedding settings lifecycle', () => {
  it('does not trigger a paid rebuild when an unchanged embedding block is resaved', async () => {
    const result = await request('/settings', { embedding: { provider: 'openrouter', model: 'test/a', revision: 9999 } }, 'put');
    expect(result.status).toBe(200); expect(state.settings.embedding.revision).toBe(5);
  });
  it('changes the model atomically with a server-owned new revision', async () => {
    await request('/settings', { embedding: { provider: 'openrouter', model: 'test/b', revision: 1 } }, 'put');
    expect(state.settings.embedding.model).toBe('test/b'); expect(state.settings.embedding.revision).toBeGreaterThan(5);
  });
  it('rejects unverified ZDR selections without committing them', async () => {
    state.allowed = false;
    const result = await request('/settings', { embedding: { provider: 'openrouter', model: 'unsafe/model' } }, 'put');
    expect(result.status).toBe(400); expect(state.writes).toBe(0); expect(state.settings.embedding.model).toBe('test/a');
  });
  it.each([null, {}, { provider: 'local', model: 'x' }, { provider: 'openrouter', model: '' }, { provider: 'openrouter', model: 3 }])('rejects malformed settings %j', async embedding => {
    const result = await request('/settings', { embedding }, 'put'); expect(result.status).toBe(400); expect(state.writes).toBe(0);
  });
  it('allows disabling when the remote policy service is unavailable', async () => {
    state.allowed = false;
    const result = await request('/settings', { embedding: { provider: 'disabled', model: '' } }, 'put');
    expect(result.status).toBe(200); expect(state.settings.embedding.provider).toBe('disabled');
  });
  it('resumes without changing revision but explicitly rebuilds with a new revision', async () => {
    await request('/embedding-retry'); expect(state.writes).toBe(0); expect(state.settings.embedding.revision).toBe(5);
    await request('/embedding-rebuild'); expect(state.writes).toBe(1); expect(state.settings.embedding.revision).toBeGreaterThan(5);
  });
  it('serializes overlapping saves and preserves unrelated settings', async () => {
    await Promise.all([
      request('/settings', { embedding: { provider: 'openrouter', model: 'test/b' } }, 'put'),
      request('/settings', { activePersonaId: 'synthetic-persona' }, 'put'),
    ]);
    expect(state.settings.embedding.model).toBe('test/b'); expect(state.settings.activePersonaId).toBe('synthetic-persona');
  });
});

describe('phone camera settings', () => {
  const phone = { openaiModel: 'gpt-image-1-mini', openaiZdrConfirmed: false, openrouterModel: 'm', quality: 'low' };
  it.each(['openai', 'openrouter', 'main', 'words'])('saves the %s camera', async (camera) => {
    const result = await request('/settings', { phone: { ...phone, camera } }, 'put');
    expect(result.status).toBe(200); expect(state.settings.phone.camera).toBe(camera);
  });
  it('rejects a camera it does not know', async () => {
    expect((await request('/settings', { phone: { ...phone, camera: 'other' } }, 'put')).status).toBe(400);
  });
});
