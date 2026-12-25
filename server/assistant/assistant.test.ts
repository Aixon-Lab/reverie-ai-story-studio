/** The assistant against a made-up library in a temporary folder, with the model scripted. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ root: '', replies: [] as (string | ((messages: any[]) => string))[], calls: [] as any[][], hang: false }));
vi.mock('../storage', async (original) => {
  const real = await original<typeof import('../storage')>();
  const f = await import('node:fs'); const o = await import('node:os'); const p = await import('node:path');
  h.root = f.mkdtempSync(p.join(o.tmpdir(), 'reverie-assistant-'));
  const dirs = Object.fromEntries(Object.entries(real.dirs).map(([k, v]) => [k, p.join(h.root, p.basename(v))]));
  for (const d of Object.values(dirs)) f.mkdirSync(d, { recursive: true });
  return { ...real, DATA_DIR: h.root, dirs };
});
vi.mock('../providers/contextLimits', () => ({ resolveContextLimit: async () => ({ contextTokens: 32_000 }) }));
vi.mock('../providers/text', async (original) => ({
  ...await original<typeof import('../providers/text')>(),
  generateText: async (_c: unknown, messages: any[]) => {
    h.calls.push(structuredClone(messages));
    const next = h.replies.shift() ?? 'Out of script.';
    const text = typeof next === 'function' ? next(messages) : next;
    let stop = () => undefined as void;
    const stopped = new Promise<void>((r) => { stop = r; });
    return { abort: () => stop(), deltas: (async function* () { for (const c of text.match(/[\s\S]{1,7}/g) ?? []) yield c; if (h.hang) await stopped; })() };
  },
}));

const { answer } = await import('./agent');
const { Library, look, plainSettings } = await import('./lookup');
const { changeTagged } = await import('./tag');
const threads = await import('./threads');

const put = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(h.root, file)), { recursive: true }); fs.writeFileSync(path.join(h.root, file), JSON.stringify(v)); };
const chat = (id: string, title: string, said: string[], extra = {}) => {
  put(`chats/${id}.meta.json`, { id, title, characterId: 'maya', createdAt: 1, updatedAt: 5, started: true, ...extra });
  fs.writeFileSync(path.join(h.root, `chats/${id}.jsonl`), said.map((text, i) => JSON.stringify({ id: `${id}-${i}`, ts: i, speaker: { type: 'character', characterId: 'maya', displayName: 'Maya' }, controlledBy: 'ai', text })).join('\n'));
};
const files = () => fs.readdirSync(h.root, { recursive: true }).filter((f) => fs.statSync(path.join(h.root, String(f))).isFile()).map((f) => [String(f), fs.readFileSync(path.join(h.root, String(f)), 'utf8')]);

beforeEach(() => {
  h.replies = []; h.calls = []; h.hang = false;
  fs.rmSync(path.join(h.root, 'assistant'), { recursive: true, force: true });
  put('characters/maya.json', { id: 'maya', name: 'Maya', description: 'A pilot with a scar on her left thumb.', personality: '', scenario: '', first_mes: '', mes_example: '', tags: [], alternate_greetings: [] });
  put('settings.json', { textConnection: { provider: 'custom', model: 'm', baseUrl: 'http://user:pw@127.0.0.1:1/v1?key=abc' } });
  put('secrets.json', { 'text.openai.apiKey': 'sk-THISISPRIVATE1234567890' });
  chat('aaaaaaaa-1', 'The quay', ['We walk along the quay.', 'The $150,000 is gone. I counted the $150,000 twice.']);
  chat('bbbbbbbb-2', 'The hotel', [...Array.from({ length: 60 }, (_, i) => `Nothing much, night ${i}.`), 'I hid the brass key inside the piano.']);
  chat('cccccccc-3', 'Never begun', ['a brass key nobody has seen'], { started: false });
});
afterAll(() => { if (h.root.startsWith(os.tmpdir())) fs.rmSync(h.root, { recursive: true, force: true }); });

const view = (p: string) => ({ path: p, label: 'Somewhere' });
const run = async (question: string, p: string, extra: Partial<Parameters<typeof answer>[0]> = {}) => {
  const seen: string[] = []; let shown = '';
  const out = await answer({ question, view: view(p), history: [], signal: new AbortController().signal, onDelta: (t) => { shown += t; }, onReset: () => { shown = ''; }, onStep: (s) => seen.push(s.label), ...extra });
  return { ...out, seen, shown };
};

describe('answering', () => {
  it('answers about the open chat in one call, with its numbered lines in front of it', async () => {
    h.replies = ['The money is gone.'];
    const r = await run('what happened?', '/chat/aaaaaaaa-1');
    expect(r).toMatchObject({ text: 'The money is gone.', shown: 'The money is gone.', seen: [] });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0][0].content).toContain('#2 Maya: The $150,000 is gone.');
    expect(h.calls[0][0].content).toContain('scar on her left thumb');
  });
  it('finds a fact in another chat from a page with no chat open', async () => {
    h.replies = ['Let me look.\n<look>{"do":"search","query":"brass key"}</look>', '<look>{"do":"chat","chat":"bbbbbbbb","around":61}</look>',
      (m) => (m.at(-1).content.includes('#61 Maya: I hid the brass key inside the piano.') ? 'In the piano.' : 'no')];
    const r = await run('where is the key?', '/novels');
    expect(r.shown).toBe('In the piano.');
    expect(r.seen).toEqual(['Searched everything for “brass key”', 'Read “The hotel” #49–61']);
    expect(h.calls[1].at(-1).content).toContain('chat "The hotel" (id bbbbbbbb) #61 Maya');
    expect(h.calls[1].at(-1).content).not.toContain('nobody has seen');
  });
  it('stops looking after a few rounds and never shows the markup', async () => {
    h.replies = Array.from({ length: 9 }, (_, i) => `<look>{"do":"search","query":"unicorn ${i}"}</look>`);
    const r = await run('where is the unicorn?', '/');
    expect(h.calls).toHaveLength(6);
    expect(r.text).toContain('could not pin that down'); expect(r.shown).not.toContain('<look>');
  });
  it('stops at once when the user does, keeping what was said', async () => {
    h.hang = true; h.replies = ['Half an answer'];
    const stop = new AbortController(); let shown = '';
    const out = await run('go on', '/', { signal: stop.signal, onDelta: (t) => { shown += t; if (shown === 'Half an answer') stop.abort(); } });
    expect(out.text).toBe('Half an answer'); expect(h.calls).toHaveLength(1);
  });
  it('keeps to a context limit the user set by hand, and ignores one they did not', async () => {
    const { contextWindow } = await import('./model');
    const library = await import('../routes/library');
    const spy = vi.spyOn(library, 'loadPreset');
    const at = async (p: object) => { spy.mockResolvedValue(p as any); return contextWindow({ textConnection: {} } as any); };
    expect(await at({ max_context: 6000, context_mode: 'manual' })).toBe(6000);
    expect(await at({ max_context: 900_000, context_mode: 'manual' })).toBe(32_000);
    expect(await at({ max_context: 6000, context_mode: 'auto' })).toBe(32_000);
    spy.mockRestore();
  });
  it('fits a small local model', async () => {
    const limits = await import('../providers/contextLimits');
    const spy = vi.spyOn(limits, 'resolveContextLimit').mockResolvedValue({ contextTokens: 4096 } as any);
    h.replies = ['ok']; await run('hello', '/chat/bbbbbbbb-2'); spy.mockRestore();
    const { estimateMessagesTokens } = await import('../../shared/engine/tokens');
    expect(estimateMessagesTokens(h.calls[0])).toBeLessThan(4096 - 500);
  });
});

describe('looking things up', () => {
  it('reads only: nothing on disk changes, whatever is asked', async () => {
    const before = files();
    const lib = new Library('aaaaaaaa-1');
    for (const r of ['search', 'chats', 'chat', 'character', 'memory', 'world', 'phone', 'lorebook', 'novel', 'skill', 'settings', 'guide', '../secrets'].map((d) => ({ do: d, query: 'key', name: 'Maya', chat: 'The quay', title: 'x' }))) {
      expect((await look(lib, r)).text.length).toBeGreaterThan(0);
    }
    expect(files()).toEqual(before);
  });
  it('never reveals a key or a password', async () => {
    const lib = new Library();
    for (const r of [{ do: 'settings' }, { do: 'search', query: 'THISISPRIVATE1234567890' }, { do: 'chat', chat: '../secrets' }, { do: 'character', name: '../../secrets' }]) {
      const { text } = await look(lib, r);
      expect(text).not.toContain('sk-THISIS'); expect(text).not.toContain('user:pw'); expect(text).not.toContain('key=abc');
    }
    expect(plainSettings({ apiKey: 'x', deep: [{ authToken: 'y', ok: 1 }] })).toEqual({ deep: [{ ok: 1 }] });
  });
  it('says what exists when a name is wrong', async () => {
    expect((await look(new Library(), { do: 'chat', chat: 'The harbour' })).text).toContain('The hotel');
  });
});

describe('threads', () => {
  it('does not bring back a thread deleted while its answer was being written', async () => {
    const t = await threads.createThread({ title: 'x' });
    await threads.removeThread(t.id);
    expect(await threads.addTurns(t.id, [threads.newTurn({ role: 'assistant', text: 'late' })])).toBeNull();
    expect(await threads.listThreads()).toEqual([]);
  });
  it('keeps every turn when several arrive at once, and spares tagged edits from delete all', async () => {
    const t = await threads.createThread({ title: 'x' });
    await threads.createThread({ id: 'tags', title: 'Tagged edits' });
    await Promise.all(Array.from({ length: 12 }, (_, i) => threads.addTurns(t.id, [threads.newTurn({ role: 'user', text: String(i) })])));
    expect((await threads.loadThread(t.id))!.turns).toHaveLength(12);
    await threads.removeAllThreads();
    expect((await threads.listThreads()).map((x) => x.id)).toEqual(['tags']);
  });
});

describe('changing a tagged message', () => {
  const text = 'The $150,000 is gone. I counted the $150,000 twice.';
  const ask = (replies: string[], ask = 'make it $200,000') => {
    h.replies = replies;
    return changeTagged({ chatId: 'aaaaaaaa-1', tagged: [{ messageId: 'aaaaaaaa-1-1', name: 'Maya', text }], ask, history: [], signal: new AbortController().signal });
  };
  it('swaps only what was asked, everywhere it appears, and writes nothing itself', async () => {
    const before = files();
    const r = await ask(['{"say":"Done.","changes":[{"n":1,"find":"$150,000","replace":"$200,000","all":true}],"rewrite":[]}']);
    expect(r.edits).toEqual([{ chatId: 'aaaaaaaa-1', messageId: 'aaaaaaaa-1-1', name: 'Maya', before: text, after: text.replaceAll('$150,000', '$200,000'), state: 'ready' }]);
    expect(h.calls[0][1].content).toContain('We walk along the quay.');
    expect(files()).toEqual(before);
  });
  it('asks again when the passage is ambiguous, then gives up without touching the message', async () => {
    const vague = '{"say":"","changes":[{"n":1,"find":"$150,000","replace":"$200,000"}]}';
    const ok = await ask([vague, '{"say":"ok","changes":[{"find":"The $150,000","replace":"The $200,000"}]}']);
    expect(h.calls[1].at(-1).content).toContain('Appears 2 times'); expect(ok.edits).toHaveLength(1);
    await expect(ask([vague, vague])).rejects.toThrow('nothing was changed');
  });
  it('answers a question without changing anything', async () => {
    expect(await ask(['{"say":"Twice.","changes":[],"rewrite":[]}'], 'how often did she count?')).toEqual({ text: 'Twice.', edits: [] });
  });
  it('refuses a change to a message that was not tagged', async () => {
    const other = '{"say":"","changes":[{"n":2,"find":"quay","replace":"pier"}]}';
    await expect(ask([other, other])).rejects.toThrow('nothing was changed');
  });
});
