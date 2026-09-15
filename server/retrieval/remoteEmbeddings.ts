import { createHash } from 'node:crypto';
import { getSecret } from '../storage';
import { zdrFetch, ZdrViolationError } from '../providers/zdr';
import { requireEmbeddingModel } from '../providers/embeddingModels';
import type { EmbeddingModel, EmbeddingSettings } from '../../shared/embedding';
import { normalize } from './core';

export class EmbeddingBlockedError extends Error {
  status = 503;
  code = 'embedding_blocked';
}
export class EmbeddingBusyError extends Error {}

/** Routing identity comes from the pinned request/catalog. Providers can echo
 * a native name (including capitalization), or omit the echo altogether.
 * Never accept arbitrary suffix matches or a different version/size. */
export function matchesEmbeddingModel(reported: unknown, model: EmbeddingModel): boolean {
  if (reported === undefined || reported === null) return true;
  if (typeof reported !== 'string' || !reported.trim()) return false;
  const names = [model.id, model.canonical, ...(model.aliases ?? [])];
  const aliases = names.flatMap(name => [name, name.slice(name.indexOf('/') + 1)])
    .map(name => name.trim().toLowerCase());
  return aliases.includes(reported.trim().toLowerCase());
}

/** No native model, worker, download, or local inference. All failures latch
 * closed until an explicit retry/model change; no provider/model fallback. */
export class RemoteEmbeddings {
  state: 'idle' | 'loading' | 'ready' | 'unavailable' = 'idle';
  dimensions = 0;
  maxInputBytes = 384;
  identity = '';
  readonly remote = true;
  error?: string;
  private controller = new AbortController();
  private preparing?: Promise<void>;
  private model?: EmbeddingModel;
  private provider = '';
  private cache = new Map<string, number[]>();
  private active = 0;
  constructor(readonly config: EmbeddingSettings) {}
  warm(): void { /* Preparation is awaited before any index or text is used. */ }
  dispose(): void {
    this.controller.abort(); this.cache.clear(); this.state = 'unavailable';
  }
  private check(): void {
    if (this.error) throw new EmbeddingBlockedError(this.error);
    if (this.controller.signal.aborted) throw new EmbeddingBlockedError('Embedding operation cancelled.');
  }
  private block(message: string): never {
    this.error = message; this.state = 'unavailable'; this.controller.abort(); this.cache.clear();
    throw new EmbeddingBlockedError(message);
  }
  async prepare(): Promise<void> {
    this.check();
    if (this.state === 'ready') return;
    if (this.preparing) return this.preparing;
    this.state = 'loading';
    this.preparing = (async () => {
      this.model = await requireEmbeddingModel(this.config.model);
      this.check();
      this.provider = this.model.providers[0];
      this.maxInputBytes = Math.max(4, Math.min(384, this.model.contextTokens - 100));
      // A fixed public probe establishes native dimensions without exposing a chat.
      const [probe] = await this.request(['Embedding compatibility check.'], 'passage', 30_000);
      this.check(); this.dimensions = probe.length;
      this.identity = JSON.stringify(['openrouter', this.model.id, this.model.canonical,
        this.provider, this.dimensions, 'retrieval-input-v1', this.config.revision ?? 0]);
      this.state = 'ready';
    })().catch(() => {
      if (this.error) throw new EmbeddingBlockedError(this.error);
      return this.block('Embedding setup blocked. Check the OpenRouter key, model availability and ZDR policy, then retry in API Connections.');
    }).finally(() => { this.preparing = undefined; });
    return this.preparing;
  }
  private async request(texts: string[], kind: 'query' | 'passage', timeout: number): Promise<number[][]> {
    this.check();
    // Revalidate before every POST. TTL never grants permission to a different route.
    const current = await requireEmbeddingModel(this.config.model);
    this.check();
    if (current.canonical !== this.model?.canonical || !current.providers.includes(this.provider))
      return this.block('Embedding model or ZDR endpoint changed. Rebuild/retry in API Connections before sending more text.');
    const key = await getSecret('text.openrouter.apiKey');
    this.check();
    if (!key) return this.block('Embedding blocked: add your OpenRouter API key in API Connections.');
    const input = texts.map(t => /\/.*e5[-/]/i.test(this.config.model)
      ? `${kind === 'query' ? 'query' : 'passage'}: ${t}` : t);
    if (input.some(t => !t.trim() || Buffer.byteLength(t, 'utf8') + 16 > current.contextTokens))
      return this.block('Embedding input exceeds the model limit. Choose a model with a larger input context.');
    const res = await zdrFetch('https://openrouter.ai/api/v1/embeddings', {
      method: 'POST', redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(timeout)]),
      body: JSON.stringify({ model: current.id, input, encoding_format: 'float',
        input_type: kind === 'query' ? 'search_query' : 'search_document',
        provider: { only: [this.provider], allow_fallbacks: false, zdr: true, data_collection: 'deny' } }),
    });
    this.check();
    if (!res.ok) return this.block(`Embedding stopped (HTTP ${res.status}). Check credits, key and ZDR availability, then retry. No fallback was attempted.`);
    const result = await res.json() as { model?: string; data?: any[] };
    this.check();
    if (!result || typeof result !== 'object' || !Array.isArray(result.data))
      return this.block('Embedding stopped: the provider returned no embedding array. Retry or choose another model.');
    if (!matchesEmbeddingModel(result.model, current))
      return this.block('Embedding stopped: the provider reported a different model. Choose another route/model or refresh the catalog.');
    if (result.data.length !== texts.length)
      return this.block(`Embedding stopped: expected ${texts.length} vectors but received ${result.data.length}. Retry or choose another model.`);
    const output: number[][] = new Array(texts.length);
    // OpenRouter's SDK permits omitted indices and consumes response order.
    // Mixed indexed/unindexed batches are ambiguous and must remain blocked.
    const ordered = result.data.every(row => row && row.index === undefined);
    for (const [position, row] of result.data.entries()) {
      const index = ordered ? position : row?.index;
      if (!Number.isInteger(index) || index < 0 || index >= texts.length || output[index]
        || !Array.isArray(row.embedding) || row.embedding.length < 1 || row.embedding.length > 8192)
        return this.block('Embedding stopped: invalid response indices or dimensions.');
      const dimensions = this.dimensions || result.data[0].embedding.length;
      try { output[index] = normalize(row.embedding, dimensions); }
      catch { return this.block('Embedding stopped: the provider returned invalid vector values or changed dimensions. Retry or choose another model.'); }
    }
    return output;
  }
  async embed(texts: string[], kind: 'query' | 'passage', timeout = 30_000): Promise<number[][]> {
    await this.prepare(); this.check();
    if (kind === 'query') texts = texts.map(text => {
      const points = Array.from(text);
      // A query may be condensed; document chunks must retain every source byte.
      while (Buffer.byteLength(points.join(''), 'utf8') > this.maxInputBytes) points.splice(Math.floor(points.length / 2), 1);
      return points.join('');
    });
    if (!texts.length) return [];
    if (texts.length > 32) throw new Error('Embedding batch too large');
    if (this.active >= 2) throw new EmbeddingBusyError('Embedding queue busy');
    const keys = texts.map(t => createHash('sha256').update(`${kind}\0${t}`).digest('hex'));
    const cached = keys.map(k => this.cache.get(k));
    if (cached.every(Boolean)) return cached as number[][];
    this.active++;
    try {
      const missing = texts.filter((_, i) => !cached[i]);
      const vectors = await this.request(missing, kind, Math.max(1, timeout));
      this.check();
      let next = 0;
      const result = cached.map(v => v ?? vectors[next++]);
      keys.forEach((k, i) => this.cache.set(k, result[i]));
      while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
      return result;
    } catch (error) {
      if (this.error) throw new EmbeddingBlockedError(this.error);
      if (error instanceof ZdrViolationError)
        return this.block('Embedding routing was refused by the zero-retention policy. Semantic search is paused; writing continues with keyword memory. Choose a verified ZDR model.');
      if (error instanceof SyntaxError)
        return this.block('Embedding provider returned invalid JSON. Semantic search is paused; writing continues with keyword memory. Retry in API Connections.');
      if (error instanceof Error && error.name === 'TimeoutError')
        return this.block('Embedding provider exceeded the network deadline. Semantic search is paused; writing continues with keyword memory. Retry in API Connections.');
      return this.block('Embedding connection failed. Semantic search is paused; writing continues with keyword memory. Retry in API Connections.');
    } finally { this.active--; }
  }
}
