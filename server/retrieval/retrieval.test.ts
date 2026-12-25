import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexContinuity, selectContinuity } from '../../shared/engine/continuity';
import type { ChatMessage } from '../../shared/types';
import { ArchiveRetrieval } from './service';
import { attachSemanticScores, DIMENSIONS, dot, normalize, representatives, retrievalChunks, retrievalQueries } from './core';

const vector = (axis: number): number[] => Array.from({ length: DIMENSIONS }, (_, i) => i === axis ? 1 : 0);
const encode = (text: string) => vector(/key|unlock|stash|flowerpot/i.test(text) ? 0 : /boat|ferry|copper/i.test(text) ? 1 : 2);
const message = (id: string, text: string): ChatMessage => ({ id, text, ts: 1, controlledBy: 'human', speaker: { type: 'user', displayName: 'Writer' } });
const engines: ArchiveRetrieval[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.clear(); vi.restoreAllMocks(); });

function fixture() {
  const files = new Map<string, any>();
  const calls: string[][] = [];
  let unlocked = true;
  let fail = false;
  const store = {
    async read<T>(key: string, fallback: T): Promise<T> { return structuredClone(files.get(key) ?? fallback); },
    async write(key: string, value: unknown) { if (fail) throw new Error('synthetic disk full'); files.set(key, structuredClone(value)); },
    async remove(key: string) { files.delete(key); },
  };
  const embedder = { state: 'ready' as const, warm() {}, dispose() {},
    async embed(texts: string[]) { calls.push(texts); return texts.map(encode); } };
  const create = () => {
    const engine = new ArchiveRetrieval(store, embedder, () => unlocked); engines.push(engine); return engine;
  };
  return { files, calls, create, lock() { unlocked = false; }, fail() { fail = true; }, recover() { fail = false; }, store, embedder };
}

describe('local hybrid archive lifecycle', () => {
  it('gives a remote query its time budget even after slow initial preparation', async () => {
    let clock = 0; vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const f = fixture(); const deadlines: (number | undefined)[] = [];
    const remote = { ...f.embedder, remote: true, prepare: async () => { clock = 5000; },
      embed: async (texts: string[], kind: string, deadline?: number) => {
        if (kind === 'query') deadlines.push(deadline!); return texts.map(encode);
      } };
    const engine = new ArchiveRetrieval(f.store, remote, () => true); engines.push(engine);
    const p = indexContinuity([message('m', 'The key is under the flowerpot.')]);
    await engine.retrieve('chat', p, []); await engine.pump(); clock = 0;
    expect((await engine.retrieve('chat', p, ['key'])).status.candidates).toBe(1);
    expect(deadlines).toEqual([undefined]); // The network deadline is owned by the remote provider.
  });
  it('keeps keyword evidence available when semantic setup is blocked', async () => {
    const f = fixture();
    const embed = vi.fn();
    const engine = new ArchiveRetrieval(f.store, { ...f.embedder, embed,
      prepare: async () => { throw new Error('Synthetic policy failure'); } }, () => true);
    engines.push(engine);
    const passages = indexContinuity([message('m', 'The key is under the flowerpot.')]);
    const result = await engine.retrieve('chat', passages, ['key']);
    expect(result.passages).toEqual(passages); expect(result.status.mode).toBe('keyword');
    expect(result.status.warning).toContain('paused'); expect(embed).not.toHaveBeenCalled();
  });
  it('rebuilds on model/dimension changes, never mixes spaces, and reuses the new index after restart', async () => {
    const f = fixture();
    const makeEmbedder = (identity: string, dimensions: number) => ({ identity, dimensions, state: 'ready' as const,
      warm() {}, dispose() {}, embed: vi.fn(async (texts: string[]) => texts.map(() => Array.from({ length: dimensions }, (_, i) => i === 0 ? 1 : 0))) });
    const a = makeEmbedder('model-a', 2); const b = makeEmbedder('model-b', 4);
    const engine = new ArchiveRetrieval(f.store, a, () => true); engines.push(engine);
    const p = indexContinuity([message('m', 'The key is under the flowerpot.')]);
    await engine.retrieve('chat', p, []); await engine.pump();
    engine.setEmbedder(b);
    const rebuilding = await engine.retrieve('chat', p, ['key']);
    expect(rebuilding.status.indexedChunks).toBe(0); expect(rebuilding.passages[0].retrievalScore).toBeUndefined();
    expect([...f.files.values()].some(v => v.model === 'model-a')).toBe(false);
    await engine.pump();
    expect((await engine.retrieve('chat', p, ['key'])).status.candidates).toBe(1);
    engine.clear();
    const reopened = new ArchiveRetrieval(f.store, makeEmbedder('model-b', 4), () => true); engines.push(reopened);
    expect((await reopened.retrieve('chat', p, [])).status.indexedChunks).toBe(1);
  });

  it('discards a late old-model batch after switching away and back', async () => {
    const f = fixture();
    let complete!: (vectors: number[][]) => void;
    const old = { ...f.embedder, identity: 'a:revision1', embed: async () => new Promise<number[][]>(r => { complete = r; }) };
    const engine = new ArchiveRetrieval(f.store, old, () => true); engines.push(engine);
    const p = indexContinuity([message('m', 'The key is under the flowerpot.')]);
    await engine.retrieve('chat', p, []); const pending = engine.pump();
    engine.setEmbedder({ ...f.embedder, identity: 'b:revision2' });
    engine.setEmbedder({ ...f.embedder, identity: 'a:revision3' });
    complete([vector(0)]); await pending;
    expect(f.files.size).toBe(0);
    await engine.retrieve('chat', p, []); await engine.pump();
    expect([...f.files.values()].every(v => v.model === 'a:revision3')).toBe(true);
  });

  it('defaults to disabled without loading local models or reading an index', async () => {
    const f = fixture(); const read = vi.spyOn(f.store, 'read');
    const engine = new ArchiveRetrieval(f.store, undefined, () => true); engines.push(engine);
    const result = await engine.retrieve('chat', indexContinuity([message('m', 'A secret key.')]), ['key']);
    expect(result.status.mode).toBe('keyword'); expect(read).not.toHaveBeenCalled();
  });

  it('chunks small-context models without losing Unicode source bytes', () => {
    const p = indexContinuity([message('m', 'A key 🗝️ is hidden. '.repeat(10))]);
    const chunks = retrievalChunks(p, 28);
    expect(chunks.every(c => Buffer.byteLength(c.text, 'utf8') <= 28)).toBe(true);
    for (const c of chunks) for (const part of c.parts ?? [{ offset: c.offset, text: c.text }]) {
      const source = p.find(passage => passage.offset <= part.offset && passage.offset + passage.text.length >= part.offset + part.text.length)!;
      expect(source.text.slice(part.offset - source.offset, part.offset - source.offset + part.text.length)).toBe(part.text);
    }
  });
  it('indexes in the background, persists, reopens without re-embedding, and retrieves a paraphrase', async () => {
    const f = fixture();
    const passages = indexContinuity([message('first', 'The brass key is beneath the flowerpot.'), message('other', 'The ferry accepts copper.')]);
    const engine = f.create();
    expect((await engine.retrieve('chat', passages, ['unlock'])).status.incomplete).toBe(true);
    await engine.pump();
    expect(f.files.size).toBe(2);
    engine.clear();
    const reopened = f.create();
    const result = await reopened.retrieve('chat', passages, ['unlock']);
    expect(result.status.mode).toBe('hybrid');
    expect(result.status.indexedChunks).toBe(result.status.totalChunks);
    expect(result.passages[0].retrievalScore).toBeGreaterThan(0);
    expect(result.passages[1].retrievalScore).toBeUndefined();
    expect(f.calls).toHaveLength(2); // One document batch and one query, no rebuild.
  });

  it('cannot resurrect edited, hidden, deleted or other-chat evidence', async () => {
    const f = fixture(); const engine = f.create();
    const original = indexContinuity([message('m', 'The key is beneath the flowerpot.')]);
    await engine.retrieve('one', original, ['unlock']); await engine.pump();
    expect((await engine.retrieve('two', original, ['unlock'])).status.indexedChunks).toBe(0);
    const changed = indexContinuity([message('m', 'The ferry takes copper.')]);
    const result = await engine.retrieve('one', changed, ['unlock']);
    expect(result.passages.some(p => p.retrievalScore)).toBe(false);
    const hidden = { ...message('m', 'The key is beneath the flowerpot.'), hiddenFromPrompt: true };
    expect((await engine.retrieve('one', indexContinuity([hidden]), ['unlock'])).passages).toHaveLength(0);
    await engine.forget('one');
    expect([...f.files.keys()]).toHaveLength(0);
  });

  it('keeps decrypted shards only while they are current, and none after a lock or a delete', async () => {
    const f = fixture(); const engine = f.create();
    const held = () => (engine as any).ready.size as number;
    const passages = indexContinuity([message('m', 'The key is beneath the flowerpot.')]);
    const reads = vi.spyOn(f.store, 'read');
    await engine.retrieve('one', passages, ['unlock']); await engine.pump();
    expect((await engine.retrieve('one', passages, ['unlock'])).passages[0].retrievalScore).toBeGreaterThan(0);
    expect(held()).toBe(1);
    reads.mockClear();
    expect((await engine.retrieve('one', passages, ['unlock'])).passages[0].retrievalScore).toBeGreaterThan(0);
    expect(reads).not.toHaveBeenCalled(); // Warm: nothing read or decrypted again.
    const edited = await engine.retrieve('one', indexContinuity([message('m', 'The ferry takes copper.')]), ['unlock']);
    expect(edited.passages.some(p => p.retrievalScore)).toBe(false);
    await engine.forget('one');
    expect(held()).toBe(0);
    await engine.retrieve('one', passages, ['unlock']); await engine.pump(); await engine.retrieve('one', passages, ['unlock']);
    expect(held()).toBe(1);
    f.lock(); engine.clear();
    expect(held()).toBe(0);
    await engine.retrieve('one', passages, ['unlock']);
    expect(held()).toBe(0);
  });

  it('drops a corrupt shard and schedules rebuilding instead of injecting it', async () => {
    const f = fixture(); const engine = f.create();
    const p = indexContinuity([message('m', 'The key is beneath the flowerpot.')]);
    await engine.retrieve('chat', p, ['unlock']); await engine.pump();
    const key = [...f.files.keys()].find(k => !k.endsWith('/manifest'))!;
    f.files.get(key).rows[0].chunk.text = 'INJECTED CORRUPT CONTENT';
    const result = await engine.retrieve('chat', p, ['unlock']);
    expect(result.passages[0].retrievalScore).toBeUndefined();
    expect(result.status.incomplete).toBe(true);
    await engine.pump();
    expect((await engine.retrieve('chat', p, ['unlock'])).status.candidates).toBe(1);
  });

  it('falls back without claiming a committed index after a failed write', async () => {
    const f = fixture(); const engine = f.create();
    const p = indexContinuity([message('m', 'The key is beneath the flowerpot.')]);
    await engine.retrieve('chat', p, ['unlock']); f.fail(); await engine.pump();
    const result = await engine.retrieve('chat', p, ['unlock']);
    expect(result.status.mode).toBe('keyword');
    expect(result.status.indexedChunks).toBe(0);
    expect(result.status.warning).toBeTruthy();
  });

  it('retries publishing a completed batch after disk recovery without re-embedding it', async () => {
    const f = fixture(); const engine = f.create();
    const p = indexContinuity([message('m', 'The key is hidden.')]);
    await engine.retrieve('chat', p, ['unlock']); f.fail(); await engine.pump(); f.recover();
    const later = Date.now() + 61_000; vi.spyOn(Date, 'now').mockReturnValue(later);
    await engine.pump();
    expect(f.files.size).toBe(2); expect(f.calls).toHaveLength(1);
  });

  it('does not publish an obsolete batch after an edit replaces the index plan', async () => {
    const f = fixture(); let complete!: (v: number[][]) => void;
    f.embedder.embed = async () => new Promise(resolve => { complete = resolve; });
    const engine = f.create();
    await engine.retrieve('chat', indexContinuity([message('m', 'The key is hidden.')]), ['unlock']);
    const job = engine.pump();
    await engine.retrieve('chat', indexContinuity([message('m', 'The ferry accepts copper.')]), ['boat']);
    complete([vector(0)]); await job;
    expect(f.files.size).toBe(0);
  });

  it('uses the reranker to reject unrelated dense candidates', async () => {
    const f = fixture();
    const reranker = Object.assign(f.embedder, { async rerank(_q: string[], texts: string[]) { return texts.map(() => -12); } });
    const engine = new ArchiveRetrieval(f.store, reranker, () => true); engines.push(engine);
    const p = indexContinuity([message('m', 'The key is hidden.')]);
    await engine.retrieve('chat', p, ['unlock']); await engine.pump();
    const result = await engine.retrieve('chat', p, ['unrelated key question']);
    expect(result.status.reranked).toBe(1); expect(result.status.candidates).toBe(0);
    expect(result.passages[0].retrievalScore).toBeUndefined();
  });

  it('does not apply an English reranker veto to another script', async () => {
    const f = fixture(); let reranked = false;
    const reranker = Object.assign(f.embedder, { async rerank(_q: string[], texts: string[]) { reranked = true; return texts.map(() => -12); } });
    const engine = new ArchiveRetrieval(f.store, reranker, () => true); engines.push(engine);
    const p = indexContinuity([message('m', '她不认识那个人。')]);
    await engine.retrieve('chat', p, ['她认识谁']); await engine.pump();
    const result = await engine.retrieve('chat', p, ['她认识谁']);
    expect(reranked).toBe(false); expect(result.status.candidates).toBe(1);
  });

  it('does no indexing or searching while locked', async () => {
    const f = fixture(); const engine = f.create(); f.lock();
    const p = indexContinuity([message('m', 'The key is beneath the flowerpot.')]);
    await engine.retrieve('chat', p, ['unlock']); await engine.pump();
    expect(f.calls).toHaveLength(0); expect(f.files.size).toBe(0);
  });

  it('does not publish a batch that completed after vault lock', async () => {
    const f = fixture();
    let complete!: (v: number[][]) => void;
    f.embedder.embed = async texts => { f.calls.push(texts); return new Promise(resolve => { complete = resolve; }); };
    const engine = f.create(); const p = indexContinuity([message('m', 'The key is hidden.')]);
    await engine.retrieve('chat', p, ['unlock']);
    const job = engine.pump(); f.lock(); engine.clear(); complete([vector(0)]); await job;
    expect(f.files.size).toBe(0);
  });

  it('removes all published shards on chat deletion', async () => {
    const f = fixture(); const engine = f.create();
    const p = indexContinuity([message('m', 'The key is hidden.')]);
    await engine.retrieve('chat', p, ['unlock']); await engine.pump();
    await engine.forget('chat');
    expect(f.files.size).toBe(0);
  });

  it('rejects unavailable semantic inference without losing keyword evidence', async () => {
    const f = fixture(); const engine = f.create();
    const p = indexContinuity([message('m', 'The key is hidden.')]);
    await engine.retrieve('chat', p, ['unlock']); await engine.pump();
    f.embedder.embed = async () => { throw new Error('synthetic timeout'); };
    const result = await engine.retrieve('chat', p, ['unlock']);
    expect(result.status.mode).toBe('keyword'); expect(result.passages).toEqual(p);
  });
});

describe('source validation, bounded chunks and ranking', () => {
  it('retains multilingual tails and exact offsets in huge messages', () => {
    const text = '她不知道这个秘密。🧭 '.repeat(400) + 'The brass key is hidden.';
    const p = indexContinuity([message('m', text)]);
    const chunks = retrievalChunks(p);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(c => c.text.length <= 640)).toBe(true);
    for (const chunk of chunks) for (const part of chunk.parts ?? [{ offset: chunk.offset, text: chunk.text }]) {
      expect(text.slice(part.offset, part.offset + part.text.length)).toBe(part.text);
    }
    expect(chunks.at(-1)?.text).toContain('brass key');
  });

  it('will not attach a score to altered text, another speaker, or another authority', () => {
    const p = indexContinuity([message('m', 'The brass key is hidden.')]);
    const chunk = retrievalChunks(p)[0];
    for (const changed of [{ text: 'The key is gone.' }, { speaker: 'Impostor' }, { authority: 'character' as const }]) {
      expect(attachSemanticScores(p, [{ chunk: { ...chunk, ...changed }, score: 1 }])[0].retrievalScore).toBeUndefined();
    }
  });

  it('does not retain the previous query score when a new query has no hit', () => {
    const p = indexContinuity([message('m', 'The key is hidden.')]);
    const previous = attachSemanticScores(p, [{ chunk: retrievalChunks(p)[0], score: 1 }]);
    expect(attachSemanticScores(previous, [])[0].retrievalScore).toBeUndefined();
  });

  it('uses semantic recall for a paraphrase while staying within the evidence budget', () => {
    const p = indexContinuity([message('old', 'The brass key is beneath the flowerpot.'), message('new', 'A boat crosses the river.')]);
    const scored = attachSemanticScores(p, [{ chunk: retrievalChunks(p)[0], score: 1 }]);
    const result = selectContinuity({ passages: scored, query: 'Where is the item to unlock it?', budget: 300, recentStart: 99 });
    expect(result.text).toContain('flowerpot'); expect(result.text).not.toContain('boat'); expect(result.tokens).toBeLessThanOrEqual(300);
  });

  it('does not fill memory with unrelated old constraints', () => {
    const p = indexContinuity([message('old', 'Actually, Mira has never met Bellamy.')]);
    expect(selectContinuity({ passages: p, query: 'Repair the damaged wagon wheel.', budget: 1000, recentStart: 10 }).text).toBe('');
  });

  it('rejects invalid dimensions, NaNs and zero vectors', () => {
    expect(() => normalize([1])).toThrow(); expect(() => normalize(Array(DIMENSIONS).fill(0))).toThrow();
    expect(() => normalize(Array(DIMENSIONS).fill(NaN))).toThrow();
    expect(dot(normalize(vector(0)), vector(0))).toBeCloseTo(1);
  });

  it('routes a minority topic as well as the dominant topic', () => {
    const chunk = retrievalChunks(indexContinuity([message('m', 'A key.')]))[0];
    const rows = Array.from({ length: 127 }, () => ({ chunk, vector: vector(1) }));
    rows.push({ chunk, vector: vector(0) });
    expect(representatives(rows).some(v => dot(v, vector(0)) > 0.99)).toBe(true);
  });

  it('bounds query length while retaining both the start and end of a long human cue', () => {
    const q = retrievalQueries('START ' + 'middle '.repeat(2000) + ' END', 'scene');
    expect(q[0]).toContain('START'); expect(q[0]).toContain('END'); expect(q[0].length).toBeLessThanOrEqual(641);
    expect(q[1]).toBe('scene');
  });
});
