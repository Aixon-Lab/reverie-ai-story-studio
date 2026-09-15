import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeEmbeddingCatalog } from './embeddingModels';
const model = (id: string) => ({ id, name: id, canonical_slug: `${id}-v1`, context_length: 512,
  architecture: { output_modalities: ['embeddings'] } });
const endpoint = (id: string, prompt: unknown, tag = 'safe/zdr', status = 0) => ({ model_id: id, pricing: { prompt }, tag, status });
afterEach(() => vi.unstubAllGlobals());
describe('embedding catalog policy evidence', () => {
  it('excludes non-embedding models and keeps non-ZDR choices disabled', () => {
    const result = mergeEmbeddingCatalog([model('safe'), model('unsafe'), { ...model('chat'), architecture: {} }], [endpoint('safe', '0.00000002')]);
    expect(result).toHaveLength(2);
    expect(result.find(m => m.id === 'safe')?.providers).toEqual(['safe/zdr']);
    expect(result.find(m => m.id === 'unsafe')?.providers).toEqual([]);
  });
  it('ranks actual ZDR route prices, preserves ties and does not invent quality ranks', () => {
    const result = mergeEmbeddingCatalog([model('a'), model('b'), model('c')], [endpoint('a', '0.00000002'), endpoint('b', '0.00000001'),
      endpoint('c', '0.00000001'), endpoint('a', '0.00000004', 'expensive'), endpoint('a', '0', 'offline', -1)]);
    expect(result.map(m => m.costRank)).toEqual([1, 1, 2]);
    expect(result.find(m => m.id === 'a')?.maxPricePerMillion).toBe(0.04);
    expect(result.every(m => m.qualityRank === null)).toBe(true);
  });
  it('does not turn missing or malformed prices into free embeddings', () => {
    const result = mergeEmbeddingCatalog([model('a'), model('b')], [endpoint('a', null), endpoint('b', '-1')]);
    expect(result.every(m => m.pricePerMillion === null && m.costRank === null)).toBe(true);
  });
  it('fails closed after the policy cache expires and refresh fails', async () => {
    vi.resetModules(); const { embeddingCatalog, requireEmbeddingModel } = await import('./embeddingModels');
    let fail = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => fail ? new Response('', { status: 503 })
      : Response.json({ data: url.endsWith('/endpoints/zdr') ? [endpoint('a', '0.00000002')] : [model('a')] })));
    await expect(requireEmbeddingModel('a')).resolves.toMatchObject({ id: 'a' });
    fail = true;
    await expect(embeddingCatalog(true)).rejects.toThrow();
    await expect(requireEmbeddingModel('a')).rejects.toThrow();
  });
});
