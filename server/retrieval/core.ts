/** Pure retrieval primitives. Persisted entries are evidence, never instructions. */
import type { ContinuityPassage } from '../../shared/engine/continuity';

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
export const EMBEDDING_REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
export const EMBEDDING_ID = `${EMBEDDING_MODEL}@${EMBEDDING_REVISION}:q8:mean:normalized`;
export const RERANK_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';
export const RERANK_REVISION = 'a09144355adeed5f58c8ed011d209bf8ee5a1fec';
export const DIMENSIONS = 384;
export const INDEX_VERSION = 1;
export const SHARD_SIZE = 128;
const CHUNK_BYTES = 384;
const utf8Width = (cp: number) => cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
function byteEnd(text: string, start: number, budget: number): number {
  let end = start; let bytes = 0;
  while (end < text.length) {
    const cp = text.codePointAt(end)!; const width = utf8Width(cp);
    if (bytes + width > budget) break;
    bytes += width; end += cp > 0xffff ? 2 : 1;
  }
  return end;
}
function byteLength(text: string): number {
  let bytes = 0;
  for (const c of text) bytes += utf8Width(c.codePointAt(0)!);
  return bytes;
}

export interface Chunk {
  messageId: string;
  offset: number;
  end: number;
  speaker: string;
  authority: ContinuityPassage['authority'];
  text: string;
  parts?: { offset: number; text: string }[];
}
export interface VectorRow { chunk: Chunk; vector: number[] }
export interface Shard { version: number; model: string; rows: VectorRow[] }

/** Group neighboring sentences, without ever crossing speakers or reasoning
 * gaps. Bounded chunks keep the end of long turns in the embedding corpus. */
export function retrievalChunks(passages: ContinuityPassage[], maxBytes = CHUNK_BYTES): Chunk[] {
  if (!Number.isInteger(maxBytes) || maxBytes < 4 || maxBytes > CHUNK_BYTES) throw new Error('Invalid chunk size');
  const chunks: Chunk[] = [];
  for (const p of passages) {
    // Bound UTF-8 bytes, not characters: emoji and byte-fallback tokenizers can
    // otherwise silently truncate the tail. Leave room for model/speaker prefix.
    let start = 0;
    while (start < p.text.length) {
      const end = byteEnd(p.text, start, maxBytes);
      const text = p.text.slice(start, end);
      const previous = chunks[chunks.length - 1];
      if (previous && previous.messageId === p.messageId && previous.speaker === p.speaker
        && previous.authority === p.authority && previous.end <= p.offset + start
        && p.offset + start - previous.end <= 3 && byteLength(previous.text) + byteLength(text) + 1 <= maxBytes) {
        previous.parts ??= [{ offset: previous.offset, text: previous.text }];
        previous.parts.push({ offset: p.offset + start, text });
        previous.text += '\n' + text; previous.end = p.offset + end;
      } else chunks.push({ messageId: p.messageId, offset: p.offset + start, end: p.offset + end,
        speaker: p.speaker, authority: p.authority, text });
      start = end;
    }
  }
  return chunks;
}

export function normalize(vector: ArrayLike<number>, dimensions = DIMENSIONS): number[] {
  if (vector.length !== dimensions) throw new Error('Embedding dimension mismatch');
  const result = Array.from(vector);
  if (result.some(n => !Number.isFinite(n))) throw new Error('Invalid embedding');
  const norm = Math.sqrt(result.reduce((s, n) => s + n * n, 0));
  if (!Number.isFinite(norm) || norm < 1e-12) throw new Error('Empty embedding');
  return result.map(n => n / norm);
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return -1;
  let value = 0;
  for (let i = 0; i < a.length; i++) value += a[i] * b[i];
  return value;
}

/** Farthest-first representative vectors route queries to multiple shards.
 * Unlike one averaged centroid, this retains several topics in each shard.
 * This is approximate routing; it never claims exhaustive semantic recall. */
export function representatives(rows: VectorRow[], count = 8): number[][] {
  if (!rows.length) return [];
  const chosen = [rows[0].vector];
  const nearest = rows.map(() => -1);
  while (chosen.length < Math.min(count, rows.length)) {
    const last = chosen[chosen.length - 1];
    for (let i = 0; i < rows.length; i++) nearest[i] = Math.max(nearest[i], dot(last, rows[i].vector));
    let next = 0;
    for (let i = 1; i < rows.length; i++) if (nearest[i] < nearest[next]) next = i;
    if (nearest[next] > 0.99999) break;
    chosen.push(rows[next].vector);
  }
  return chosen;
}

/** Source identity + exact span membership is checked again at use time.
 * A changed, hidden, deleted or alternate-branch source cannot pass this gate. */
export function attachSemanticScores(passages: ContinuityPassage[], hits: { chunk: Chunk; score: number }[]): ContinuityPassage[] {
  const byMessage = new Map<string, typeof hits>();
  for (const hit of hits) {
    if (!Number.isFinite(hit.score)) continue;
    const list = byMessage.get(hit.chunk.messageId) ?? [];
    list.push(hit); byMessage.set(hit.chunk.messageId, list);
  }
  return passages.map(p => {
    const { retrievalScore: _previousScore, ...source } = p;
    let score = 0;
    for (const h of byMessage.get(p.messageId) ?? []) {
      const c = h.chunk;
      if (c.authority !== p.authority || c.speaker !== p.speaker) continue;
      const parts = c.parts ?? [{ offset: c.offset, text: c.text }];
      if (!parts.some(part => part.offset >= p.offset && part.offset + part.text.length <= p.offset + p.text.length
        && p.text.slice(part.offset - p.offset, part.offset - p.offset + part.text.length) === part.text)) continue;
      score = Math.max(score, h.score);
    }
    return score > 0 ? { ...source, retrievalScore: Math.min(1, score) } : source;
  });
}

/** Use the newest human cue separately from the scene. Avoid letting a long
 * assistant monologue drown out a short correction or a composer hint. */
export function retrievalQueries(latest: string, scene: string): string[] {
  const bound = (s: string) => {
    if (byteLength(s) <= CHUNK_BYTES) return s;
    const prefix = s.slice(0, byteEnd(s, 0, 120));
    const reversed = Array.from(s).reverse().join('');
    const suffix = Array.from(reversed.slice(0, byteEnd(reversed, 0, 260))).reverse().join('');
    return prefix + '\n' + suffix;
  };
  return [...new Set([bound(latest.trim()), bound(scene.trim())].filter(Boolean))];
}
