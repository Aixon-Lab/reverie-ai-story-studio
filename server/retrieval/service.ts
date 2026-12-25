/** Embedded, vault-protected semantic index. No daemon, external vector service,
 * process. Immutable shards survive restarts; source text remains the
 * authority and is verified against the current prompt branch on every read. */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage';
import { onVaultLock, vaultState } from '../vault';
import type { ContinuityPassage } from '../../shared/engine/continuity';
import { EmbeddingBlockedError, EmbeddingBusyError } from './remoteEmbeddings';
import { withinRecallBudget, RetrievalWaitExpired } from './deadline';
import { attachSemanticScores, DIMENSIONS, dot, EMBEDDING_ID, INDEX_VERSION, normalize,
  representatives, retrievalChunks, SHARD_SIZE, type Chunk, type Shard, type VectorRow } from './core';

interface Descriptor { count: number; representatives: number[][] }
interface Manifest { version: number; model: string; shards: Record<string, Descriptor> }
interface Plan {
  key: string;
  desired: Map<string, Chunk[]>;
  manifest: Manifest;
  partial?: { key: string; rows: VectorRow[] };
  touched: number;
}
export interface RetrievalStatus {
  mode: 'hybrid' | 'keyword';
  embedding: 'idle' | 'loading' | 'ready' | 'unavailable';
  indexedChunks: number;
  totalChunks: number;
  searchedShards: number;
  totalShards: number;
  candidates: number;
  reranked?: number;
  elapsedMs: number;
  incomplete: boolean;
  warning?: string;
}
interface Store {
  read<T>(key: string, fallback: T): Promise<T>;
  write(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  clearChat?(key: string): Promise<void>;
}
export interface Embedder {
  identity?: string;
  dimensions?: number;
  maxInputBytes?: number;
  remote?: boolean;
  disabled?: boolean;
  error?: string;
  prepare?(): Promise<void>;
  state: RetrievalStatus['embedding'];
  warm(): void;
  embed(texts: string[], kind: 'query' | 'passage', timeout?: number): Promise<number[][]>;
  rerank?(queries: string[], texts: string[], timeout?: number): Promise<number[]>;
  dispose(): void;
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const emptyManifest = (model = EMBEDDING_ID): Manifest => ({ version: INDEX_VERSION, model, shards: {} });
const validManifest = (m: Manifest, model = EMBEDDING_ID, dimensions = DIMENSIONS) => m?.version === INDEX_VERSION && m.model === model
  && m.shards && typeof m.shards === 'object' && Object.entries(m.shards).every(([id, d]) =>
    /^[a-f0-9]{64}$/.test(id) && d && Number.isInteger(d.count) && d.count > 0 && d.count <= SHARD_SIZE
    && Array.isArray(d.representatives) && d.representatives.length > 0 && d.representatives.length <= 8
    && d.representatives.every(v => Array.isArray(v) && v.length === dimensions && v.every(Number.isFinite)));

const fileStore: Store = {
  async read<T>(key: string, fallback: T) { return readJson(file(key), fallback); },
  async write(key, value) {
    if (vaultState() === 'locked') throw new Error('Vault locked');
    const target = file(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (vaultState() === 'locked') throw new Error('Vault locked');
    await writeJsonAtomic(target, value);
  },
  async remove(key) { await fs.unlink(file(key)).catch(e => { if (e.code !== 'ENOENT') throw e; }); },
  async clearChat(key) {
    const directory = path.dirname(file(`${key}/manifest`));
    const entries = await fs.readdir(directory).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    for (const name of entries) {
      if (/^(?:manifest|[a-f0-9]{64})\.json(?:\.\d+\.tmp)?$/.test(name)) await fs.unlink(path.join(directory, name)).catch(e => { if (e.code !== 'ENOENT') throw e; });
    }
  },
};
function file(key: string): string {
  if (!/^[a-f0-9]{64}\/(?:manifest|[a-f0-9]{64})$/.test(key)) throw new Error('Invalid retrieval key');
  return path.join(DATA_DIR, 'retrieval', `${key}.json`);
}

/** Held in memory at once, across conversations: about 16,000 passages, 65 MB at 1024 dimensions. */
const READY_SHARDS = 128;

export const disabledEmbedder = (): Embedder => ({ disabled: true, state: 'idle', warm() {}, dispose() {}, async embed() { return []; } });

export class ArchiveRetrieval {
  private plans = new Map<string, Plan>();
  private timer?: ReturnType<typeof setTimeout>;
  private pumping = false;
  private epoch = 0;
  private failureUntil = 0;
  private locks = new Map<string, Promise<unknown>>();
  private sourceRevisions = new Map<string, number>();
  /**
   * Shards already decrypted, parsed and checked against their own hash. They are
   * immutable, so the only cost of a search is the arithmetic; reading them from
   * disk every turn was some thirty times slower. Emptied when the vault locks.
   */
  private ready = new Map<string, { chunk: Chunk; vector: Float32Array }[]>();
  constructor(private store: Store = fileStore, private embedder: Embedder = disabledEmbedder(),
    private unlocked: () => boolean = () => vaultState() !== 'locked') {}

  private get identity() { return this.embedder.identity ?? EMBEDDING_ID; }
  private get dimensions() { return this.embedder.dimensions ?? DIMENSIONS; }
  setEmbedder(embedder: Embedder): void {
    this.clear(); this.failureUntil = 0; this.embedder = embedder;
  }
  get blocked(): string | undefined { return this.embedder.error; }
  sourceRevision(chatId: string): number { return this.sourceRevisions.get(hash(chatId)) ?? 0; }

  clear(): void {
    this.epoch++;
    clearTimeout(this.timer); this.timer = undefined;
    this.plans.clear(); this.ready.clear(); this.embedder.dispose();
  }

  async forget(chatId: string): Promise<void> {
    const key = hash(chatId);
    this.sourceRevisions.set(key, (this.sourceRevisions.get(key) ?? 0) + 1);
    this.plans.delete(key);
    for (const id of this.ready.keys()) if (id.startsWith(`${key}/`)) this.ready.delete(id);
    await this.serial(key, async () => {
      const manifest = await this.store.read(`${key}/manifest`, emptyManifest(this.identity)).catch(() => emptyManifest(this.identity));
      if (validManifest(manifest, this.identity, this.dimensions)) for (const id of Object.keys(manifest.shards)) {
        if (/^[a-f0-9]{64}$/.test(id)) await this.store.remove(`${key}/${id}`);
      }
      await this.store.remove(`${key}/manifest`);
      await this.store.clearChat?.(key);
    });
  }

  /** A per-chat queue prevents two overlapping generations from publishing
   * different manifests over each other. No raw source enters a diagnostic. */
  private async serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.locks.set(key, next);
    try { return await next; } finally { if (this.locks.get(key) === next) this.locks.delete(key); }
  }

  private schedule(): void {
    if (this.timer || this.pumping || !this.unlocked() || this.embedder.disabled || this.embedder.error) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.pump();
    }, this.embedder.state === 'ready' && Date.now() >= this.failureUntil ? 150 : 2000);
    this.timer.unref();
  }

  /** One small embedding batch per tick; query jobs have worker priority. */
  async pump(): Promise<void> {
    if (this.pumping || !this.unlocked() || this.embedder.disabled || this.embedder.error) return;
    this.pumping = true;
    const epoch = this.epoch;
    try {
      if (Date.now() < this.failureUntil) return;
      this.embedder.warm();
      if (this.embedder.state !== 'ready') return;
      for (const plan of this.plans.values()) {
        const key = [...plan.desired.keys()].find(k => !plan.manifest.shards[k]);
        if (!key) continue;
        if (plan.partial?.key !== key) plan.partial = { key, rows: [] };
        const partial = plan.partial;
        const chunks = plan.desired.get(key)!;
        if (partial.rows.length < chunks.length) {
          const batch = chunks.slice(partial.rows.length, partial.rows.length + (this.embedder.remote ? 32 : 4));
          const vectors = await this.embedder.embed(batch.map(c => `${Array.from(c.speaker).slice(0, 16).join('')}: ${c.text}`), 'passage');
          if (vectors.length !== batch.length) throw new Error('Incomplete embedding batch');
          if (epoch !== this.epoch || this.plans.get(plan.key) !== plan || !this.unlocked()) return;
          partial.rows.push(...batch.map((chunk, i) => ({ chunk, vector: normalize(vectors[i], this.dimensions) })));
        }
        if (partial.rows.length === chunks.length) {
          const shard: Shard = { version: INDEX_VERSION, model: this.identity, rows: partial.rows };
          await this.serial(plan.key, async () => {
            if (epoch !== this.epoch || this.plans.get(plan.key) !== plan || !this.unlocked()) return;
            await this.store.write(`${plan.key}/${key}`, shard);
            if (epoch !== this.epoch || this.plans.get(plan.key) !== plan || !this.unlocked()) return;
            const descriptor = { count: shard.rows.length, representatives: representatives(shard.rows) };
            // Publish only after the entire immutable shard is durable.
            const manifest = { ...plan.manifest, shards: { ...plan.manifest.shards, [key]: descriptor } };
            await this.store.write(`${plan.key}/manifest`, manifest);
            if (epoch === this.epoch) { plan.manifest = manifest; plan.partial = undefined; }
          });
        }
        // Rotate chats so one long archive cannot starve another.
        if (this.plans.get(plan.key) === plan) { this.plans.delete(plan.key); this.plans.set(plan.key, plan); }
        break;
      }
    } catch (error) {
      if (epoch === this.epoch) {
        if (error instanceof EmbeddingBusyError) { this.failureUntil = Date.now() + 350; return; }
        this.failureUntil = Date.now() + 60_000;
        if (this.embedder.remote && !this.embedder.error) {
          this.embedder.error = 'Archive indexing stopped after an error. Check storage and retry in API Connections.';
          this.embedder.dispose();
        }
      }
    } finally {
      this.pumping = false;
      if (this.plans.size && [...this.plans.values()].some(p => p.desired.size > Object.keys(p.manifest.shards).length)) this.schedule();
    }
  }

  async retrieve(chatId: string, passages: ContinuityPassage[], queries: string[], deadlineMs = this.embedder.remote ? 3000 : 450): Promise<{ passages: ContinuityPassage[]; status: RetrievalStatus }> {
    if (passages.some(p => p.retrievalScore !== undefined)) passages = attachSemanticScores(passages, []);
    const start = performance.now();
    const epoch = this.epoch;
    const status: RetrievalStatus = { mode: 'keyword', embedding: this.embedder.state, indexedChunks: 0,
      totalChunks: 0, totalShards: 0, searchedShards: 0, candidates: 0, elapsedMs: 0, incomplete: false };
    const finish = (result = passages) => {
      const elapsedMs = Math.round(performance.now() - start);
      if (elapsedMs > deadlineMs && !status.warning) status.warning = 'Local archive processing exceeded the search latency target.';
      return { passages: result, status: { ...status, elapsedMs } };
    };
    if (!this.unlocked() || !passages.length || this.embedder.disabled) return finish();
    try { await withinRecallBudget(Promise.resolve(this.embedder.prepare?.()), deadlineMs); } catch (error) {
      if (epoch !== this.epoch) return finish();
      status.embedding = this.embedder.state;
      status.incomplete = true;
      status.warning = error instanceof RetrievalWaitExpired
        ? 'Semantic memory is still connecting. This turn uses keyword continuity.'
        : 'Semantic memory is paused. This turn uses keyword continuity; check Memory embeddings to resume semantic search.';
      return finish();
    }
    if (epoch !== this.epoch || !this.unlocked()) return finish();
    const key = hash(chatId);
    const chunks = retrievalChunks(passages, this.embedder.maxInputBytes);
    const desired = new Map<string, Chunk[]>();
    for (let i = 0; i < chunks.length; i += SHARD_SIZE) {
      const slice = chunks.slice(i, i + SHARD_SIZE);
      desired.set(hash([INDEX_VERSION, this.identity, slice]), slice);
    }
    status.totalChunks = chunks.length; status.totalShards = desired.size;
    try {
      const plan = await this.serial(key, async () => {
        let current = this.plans.get(key);
        if (current && [...desired.keys()].join() === [...current.desired.keys()].join()) return current;
        // Derived cache corruption is recoverable from the canonical transcript.
        const stored = current?.manifest ?? await this.store.read(`${key}/manifest`, emptyManifest(this.identity)).catch(() => emptyManifest(this.identity));
        if (!validManifest(stored, this.identity, this.dimensions)) {
          // Under the per-chat write lock, remove old-generation orphans too.
          // No old batch can publish after this epoch changed.
          if (epoch !== this.epoch || !this.unlocked()) throw new Error('Retrieval changed');
          await this.store.clearChat?.(key);
        }
        const manifest = validManifest(stored, this.identity, this.dimensions) ? stored : emptyManifest(this.identity);
        const kept = Object.fromEntries(Object.entries(manifest.shards).filter(([id]) => desired.has(id)));
        const obsolete = Object.keys(stored?.shards && typeof stored.shards === 'object' ? stored.shards : {}).filter(id => !desired.has(id) && /^[a-f0-9]{64}$/.test(id));
        current = { key, desired, manifest: { ...emptyManifest(this.identity), shards: kept }, touched: Date.now() };
        if (epoch !== this.epoch || !this.unlocked()) throw new Error('Vault locked');
        if (obsolete.length) {
          await this.store.write(`${key}/manifest`, current.manifest);
          for (const id of obsolete) await this.store.remove(`${key}/${id}`);
        }
        if (epoch !== this.epoch || !this.unlocked()) throw new Error('Vault locked');
        this.plans.set(key, current);
        // Bound decrypted plan caches. Disk shards remain available on revisit.
        while (this.plans.size > 2) this.plans.delete(this.plans.keys().next().value!);
        return current;
      });
      if (epoch !== this.epoch || !this.unlocked()) return finish();
      status.indexedChunks = Object.values(plan.manifest.shards).reduce((s, d) => s + d.count, 0);
      status.incomplete = status.indexedChunks < status.totalChunks;
      this.embedder.warm(); this.schedule(); status.embedding = this.embedder.state;
      if (Date.now() < this.failureUntil) status.warning = 'Semantic indexing is paused after a local failure; it will retry automatically.';
      if (this.embedder.state !== 'ready' || !status.indexedChunks || !queries.length) {
        status.warning ??= 'Semantic memory is warming or indexing. Current-branch keyword continuity is active.';
        return finish();
      }
      // Setup and parsing must not consume the network query's entire deadline.
      const searchStart = performance.now();
      const remaining = () => Math.max(1, deadlineMs - (performance.now() - searchStart));
      const vectors = await withinRecallBudget(this.embedder.embed(queries.slice(0, 2), 'query',
        this.embedder.remote ? undefined : remaining()), remaining());
      if (epoch !== this.epoch || !this.unlocked()) return finish();
      const ranked = Object.entries(plan.manifest.shards).map(([id, d]) => ({ id,
        score: Math.max(...d.representatives.flatMap(v => vectors.map(q => dot(q, v)))) }))
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, READY_SHARDS);
      const hits: { chunk: Chunk; score: number }[] = [];
      for (const { id } of ranked) {
        if (performance.now() - searchStart >= deadlineMs || epoch !== this.epoch || !this.unlocked()) break;
        const cached = this.ready.get(`${key}/${id}`);
        if (cached) {
          status.searchedShards++;
          for (const row of cached) {
            const score = Math.max(...vectors.map(v => dot(v, row.vector)));
            if (score >= (this.embedder.remote ? 0.35 : 0.65)) hits.push({ chunk: row.chunk, score });
          }
          continue;
        }
        const shard = await this.store.read<Shard | null>(`${key}/${id}`, null).catch(() => null);
        if (!shard || shard.version !== INDEX_VERSION || shard.model !== this.identity
          || !Array.isArray(shard.rows) || shard.rows.length > SHARD_SIZE
          || hash([INDEX_VERSION, this.identity, shard.rows.map(r => r?.chunk)]) !== id) {
          delete plan.manifest.shards[id]; status.incomplete = true;
          continue;
        }
        status.searchedShards++;
        if (epoch === this.epoch && this.unlocked() && this.plans.get(key) === plan && shard.rows.every(r => Array.isArray(r.vector) && r.vector.length === this.dimensions && r.vector.every(Number.isFinite))) {
          this.ready.set(`${key}/${id}`, shard.rows.map(r => ({ chunk: r.chunk, vector: Float32Array.from(r.vector) })));
          while (this.ready.size > READY_SHARDS) this.ready.delete(this.ready.keys().next().value!);
        }
        for (const row of shard.rows) {
          if (!Array.isArray(row.vector) || row.vector.length !== this.dimensions || row.vector.some(n => !Number.isFinite(n))) {
            delete plan.manifest.shards[id]; status.incomplete = true; continue;
          }
          const score = Math.max(...vectors.map(v => dot(v, row.vector)));
          // Broad recall first. A cosine cutoff alone discarded true paraphrases
          // in the synthetic evaluation; the second stage judges relevance.
          if (score >= (this.embedder.remote ? 0.35 : 0.65)) hits.push({ chunk: row.chunk, score });
        }
      }
      hits.sort((a, b) => b.score - a.score);
      // Deduplicate repeated prose before spending cross-encoder work on it.
      const unique = [...new Map(hits.map(h => [JSON.stringify([h.chunk.authority, h.chunk.speaker, h.chunk.text]), h])).values()]
        .sort((a, b) => b.score - a.score).slice(0, 24);
      let best = unique.filter(h => h.score >= (this.embedder.remote ? Math.max(0.35, (unique[0]?.score ?? 1) - 0.15) : 0.78)).map((h, i) => ({ ...h, score: 60 / (60 + i + 1) }));
      // This lightweight reranker is English-trained. Keep multilingual dense
      // retrieval intact for other scripts rather than applying an English veto.
      const english = queries.every(q => !/[^\p{Script=Latin}\p{N}\p{P}\p{Z}\p{S}\s]/u.test(q));
      if (unique.length && this.embedder.rerank && english && remaining() > 20) {
        try {
          const scores = await this.embedder.rerank(queries.slice(0, 2), unique.map(h => h.chunk.text), remaining());
          if (scores.length !== unique.length || scores.some(n => !Number.isFinite(n))) throw new Error('Invalid reranking result');
          status.reranked = unique.length;
          // A permissive lower bound and relative margin suppress unrelated
          // top-k fill. These are heuristics, not calibrated truth probabilities.
          const top = Math.max(...scores);
          best = unique.map((h, i) => ({ ...h, score: scores[i] }))
            .filter(h => h.score >= -10.5 && h.score >= top - 3)
            .sort((a, b) => b.score - a.score).map((h, i) => ({ ...h, score: 60 / (60 + i + 1) }));
        } catch { status.warning = 'Local reranking exceeded its budget or failed; vector and keyword recall remain active.'; }
      }
      status.mode = 'hybrid'; status.candidates = best.length;
      if (status.searchedShards < ranked.length) status.warning = 'Semantic search reached its time budget; keyword continuity remains active.';
      if (epoch !== this.epoch || !this.unlocked()) return finish();
      return finish(attachSemanticScores(passages, best));
    } catch (error) {
      status.embedding = this.embedder.state;
      if (error instanceof EmbeddingBlockedError) status.incomplete = true;
      status.warning = 'Semantic memory was unavailable or exceeded its time budget; keyword continuity is active.';
      return finish();
    }
  }
}

export const archiveRetrieval = new ArchiveRetrieval();
onVaultLock(() => archiveRetrieval.clear());
