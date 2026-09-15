import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ response: {} as any, calls: [] as string[] }));
vi.mock('../storage', () => ({ getSecret: async () => 'synthetic-key' }));
vi.mock('./zdr', () => ({ zdrFetch: async (url: string) => { state.calls.push(url); return { ok: true, json: async () => state.response }; } }));
import { clearContextLimitCache, resolveContextLimit } from './contextLimits';
beforeEach(() => { clearContextLimitCache(); state.calls = []; state.response = {}; });

describe('selected model context discovery', () => {
  it('follows larger and smaller live model windows independently', async () => {
    state.response = { data: [{ id: 'large', context_length: 1000000 }, { id: 'small', context_length: 8192 }] };
    expect((await resolveContextLimit({ provider: 'openrouter', model: 'large' })).contextTokens).toBe(1000000);
    expect((await resolveContextLimit({ provider: 'openrouter', model: 'small' })).contextTokens).toBe(8192);
  });
  it('discovers a custom server window and separates cache entries by endpoint', async () => {
    state.response = { data: [{ id: 'local', max_model_len: 65536 }] };
    expect((await resolveContextLimit({ provider: 'custom', model: 'local', baseUrl: 'http://synthetic.invalid/v1' })).contextTokens).toBe(65536);
    state.response.data[0].max_model_len = 16384;
    expect((await resolveContextLimit({ provider: 'custom', model: 'local', baseUrl: 'http://other.invalid' })).contextTokens).toBe(16384);
    expect(state.calls).toEqual(['http://synthetic.invalid/v1/models', 'http://other.invalid/v1/models']);
  });
  it('does not hide estimated provenance behind a cache hit', async () => {
    const conn = { provider: 'custom' as const, model: 'unknown' };
    expect((await resolveContextLimit(conn)).source).toBe('default');
    expect((await resolveContextLimit(conn)).resolvedSource).toBe('default');
  });
  it('rejects invalid model metadata and output allowances', async () => {
    state.response = { data: [{ id: 'unknown', context_length: -1 }] };
    expect((await resolveContextLimit({ provider: 'openrouter', model: 'unknown' })).source).toBe('default');
    clearContextLimitCache();
    state.response = { data: [{ id: 'unknown', context_length: 32000, top_provider: { max_completion_tokens: -50 } }] };
    expect((await resolveContextLimit({ provider: 'openrouter', model: 'unknown' })).maxOutputTokens).toBeUndefined();
  });
});
