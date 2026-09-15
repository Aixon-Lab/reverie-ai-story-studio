import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMBEDDING_MODEL, EMBEDDING_REVISION, RERANK_MODEL, RERANK_REVISION, normalize } from './core';

export class LocalEmbeddings {
  private worker?: Worker;
  private sequence = 0;
  private epoch = 0;
  private retryAt = 0;
  private memo = new Map<string, number[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private pending = new Map<number, { resolve: (v: number[][]) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private rankings = new Map<number, { resolve: (v: number[]) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  state: 'idle' | 'loading' | 'ready' | 'unavailable' = 'idle';

  constructor(private cacheDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../models/embeddings')) {}

  warm(): void {
    if (this.worker || Date.now() < this.retryAt) return;
    this.state = 'loading';
    const worker = new Worker(new URL('./embeddingWorker.mjs', import.meta.url), {
      workerData: { model: EMBEDDING_MODEL, revision: EMBEDDING_REVISION,
        reranker: RERANK_MODEL, rerankRevision: RERANK_REVISION, cacheDir: this.cacheDir },
    });
    this.worker = worker;
    worker.unref();
    this.timer = setTimeout(() => this.fail(), 180_000);
    this.timer.unref();
    worker.on('error', () => this.fail());
    worker.on('exit', () => { if (this.worker === worker) this.fail(); });
    worker.on('message', msg => {
      if (this.worker !== worker) return;
      if (msg.fatal) { this.fail(); return; }
      if (msg.ready) { clearTimeout(this.timer); this.state = 'ready'; return; }
      const ranking = this.rankings.get(msg.id);
      if (ranking) {
        this.rankings.delete(msg.id); clearTimeout(ranking.timer);
        if (msg.error || !Array.isArray(msg.scores) || msg.scores.some((n: number) => !Number.isFinite(n))) ranking.reject(new Error('Local reranking failed'));
        else ranking.resolve(msg.scores);
        return;
      }
      const job = this.pending.get(msg.id);
      if (!job) return;
      this.pending.delete(msg.id); clearTimeout(job.timer);
      if (msg.error) job.reject(new Error('Local embedding failed'));
      else {
        try { job.resolve(msg.vectors.map((v: number[]) => normalize(v))); }
        catch { job.reject(new Error('Invalid local embedding result')); }
      }
    });
  }

  private fail(): void {
    this.dispose(); this.state = 'unavailable'; this.retryAt = Date.now() + 60_000;
  }

  async embed(texts: string[], kind: 'query' | 'passage', timeoutMs = 30_000): Promise<number[][]> {
    const epoch = this.epoch;
    const keys = texts.map(text => createHash('sha256').update(kind + '\n' + text).digest('hex'));
    const cached = keys.map(key => this.memo.get(key));
    const missing = [...new Set(keys.filter(key => !this.memo.has(key)))];
    if (missing.length) {
      const values = await this.run(missing.map(key => texts[keys.indexOf(key)]), kind, timeoutMs);
      if (epoch !== this.epoch) throw new Error('Embedding stopped');
      if (values.length !== missing.length) throw new Error('Incomplete embedding result');
      missing.forEach((key, i) => this.memo.set(key, values[i]));
    }
    const result = keys.map((key, i) => cached[i] ?? this.memo.get(key)!);
    while (this.memo.size > 512) this.memo.delete(this.memo.keys().next().value!);
    return result;
  }

  private run(texts: string[], kind: 'query' | 'passage', timeoutMs: number): Promise<number[][]> {
    if (this.state !== 'ready' || !this.worker || this.pending.size >= 8) return Promise.reject(new Error('Embedding is not ready'));
    if (!texts.length || texts.length > 4) return Promise.reject(new Error('Invalid embedding batch'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.worker?.postMessage({ id, cancel: true });
        reject(new Error('Embedding deadline exceeded'));
        if (kind === 'passage') this.fail(); // Recover a wedged native inference session.
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ id, kind, texts });
    });
  }

  rerank(queries: string[], texts: string[], timeoutMs = 300): Promise<number[]> {
    if (!this.worker || this.state !== 'ready' || this.rankings.size >= 2 || !texts.length || texts.length > 24
      || !queries.length || queries.length > 2) return Promise.reject(new Error('Reranking is not ready'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.rankings.delete(id); this.worker?.postMessage({ id, cancel: true });
        reject(new Error('Reranking deadline exceeded'));
      }, timeoutMs);
      timer.unref(); this.rankings.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ id, kind: 'rerank', queries, texts });
    });
  }

  dispose(): void {
    this.epoch++;
    clearTimeout(this.timer);
    const worker = this.worker; this.worker = undefined;
    void worker?.terminate();
    for (const job of this.pending.values()) {
      clearTimeout(job.timer); job.reject(new Error('Embedding stopped'));
    }
    for (const job of this.rankings.values()) { clearTimeout(job.timer); job.reject(new Error('Reranking stopped')); }
    this.rankings.clear();
    this.pending.clear(); this.memo.clear(); this.state = 'idle';
  }
}
