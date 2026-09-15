/** Public metadata only. User text is never part of catalog/policy discovery. */
import { zdrFetch } from './zdr';
import type { EmbeddingModel } from '../../shared/embedding';

const BASE = 'https://openrouter.ai/api/v1';
type Row = Record<string, any>;
let cached: { until: number; models: EmbeddingModel[] } | undefined;
let pending: Promise<EmbeddingModel[]> | undefined;

async function metadata(route: string): Promise<Row[]> {
  const res = await zdrFetch(`${BASE}${route}`, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!res.ok) throw new Error(`Embedding policy/catalog unavailable (HTTP ${res.status}). No embedding text sent.`);
  const body = await res.json() as { data?: unknown };
  if (!Array.isArray(body?.data)) throw new Error('Invalid embedding policy/catalog. No embedding text sent.');
  return body.data;
}
const price = (v: unknown): number | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n * 1_000_000) && n >= 0 ? n * 1_000_000 : null;
};

export function mergeEmbeddingCatalog(models: Row[], endpoints: Row[]): EmbeddingModel[] {
  const result = models.filter(m => typeof m.id === 'string' && typeof m.canonical_slug === 'string'
    && m.architecture?.output_modalities?.includes('embeddings')).map(m => {
    const routes = endpoints.filter(e => e.model_id === m.id && e.status === 0
      && typeof e.tag === 'string' && /^[a-z0-9_./-]+$/i.test(e.tag));
    const prices = routes.map(e => price(e.pricing?.prompt)).filter((p): p is number => p !== null);
    return {
      id: m.id, name: typeof m.name === 'string' ? m.name : m.id, canonical: m.canonical_slug,
      aliases: typeof m.hugging_face_id === 'string' && m.hugging_face_id.trim() ? [m.hugging_face_id.trim()] : [],
      contextTokens: Number.isInteger(m.context_length) && m.context_length > 0 ? m.context_length : 0,
      pricePerMillion: prices.length ? Math.min(...prices) : null,
      maxPricePerMillion: prices.length ? Math.max(...prices) : null,
      providers: [...new Set<string>(routes.sort((a, b) => (price(a.pricing?.prompt) ?? Infinity)
        - (price(b.pricing?.prompt) ?? Infinity) || a.tag.localeCompare(b.tag)).map(e => e.tag))],
      costRank: null, qualityRank: null,
    } satisfies EmbeddingModel;
  });
  const sortedPrices = [...new Set(result.filter(m => m.providers.length && m.pricePerMillion !== null)
    .map(m => m.pricePerMillion!))].sort((a, b) => a - b);
  return result.map(m => ({ ...m, costRank: m.pricePerMillion === null ? null : sortedPrices.indexOf(m.pricePerMillion) + 1 }))
    .sort((a, b) => Number(!a.providers.length) - Number(!b.providers.length)
      || (a.pricePerMillion ?? Infinity) - (b.pricePerMillion ?? Infinity) || a.name.localeCompare(b.name));
}

/** Short-lived evidence; an expired or failed refresh is never replaced by stale evidence. */
export async function embeddingCatalog(refresh = false): Promise<EmbeddingModel[]> {
  if (!refresh && cached && cached.until > Date.now()) return cached.models;
  if (pending) return pending;
  pending = Promise.all([metadata('/embeddings/models'), metadata('/endpoints/zdr')])
    .then(([models, endpoints]) => {
      const result = mergeEmbeddingCatalog(models, endpoints);
      cached = { models: result, until: Date.now() + 60_000 };
      return result;
    }).catch(e => { cached = undefined; throw e; }).finally(() => { pending = undefined; });
  return pending;
}

export async function requireEmbeddingModel(id: string): Promise<EmbeddingModel> {
  const model = (await embeddingCatalog()).find(m => m.id === id);
  if (!model || !model.providers.length || !model.contextTokens)
    throw new Error('Embedding blocked: this model has no verified, available ZDR endpoint. Choose another model.');
  return model;
}
