/** The living world end to end on synthetic storage and scripted models: no disk, no network. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPreset } from '../../shared/codec/preset';
import { parseCard } from '../../shared/codec/card';
import type { ChatMessage } from '../../shared/types';
import { castId, type WorldFile } from '../../shared/world/types';

const s = vi.hoisted(() => ({
  files: new Map<string, unknown>(), messages: [] as any[], card: null as any, preset: null as any, settings: null as any,
  sent: null as any, reply: 'The door opens. "Is this the place?" Ines asks.', deleted: false,
}));
const llm = vi.hoisted(() => ({ generateOnce: vi.fn(), generateText: vi.fn() }));
const guidance = vi.hoisted(() => vi.fn());
vi.mock('../storage', () => ({
  dirs: { worlds: '/w', context: '/s', reasoning: '/s', chats: '/c', characters: '/ch', phones: '/p' }, DATA_DIR: '/s',
  readJson: async (f: string, fallback: unknown) => (s.files.has(f) ? structuredClone(s.files.get(f)) : fallback),
  writeJsonAtomic: async (f: string, d: unknown) => { s.files.set(f, structuredClone(d)); },
  sanitizeId: (id: string) => id, getSecret: async () => undefined,
}));
vi.mock('node:fs/promises', () => ({ default: { mkdir: async () => undefined, rm: async (f: string) => { s.files.delete(f); } } }));
vi.mock('../providers/text', () => llm);
vi.mock('../lib/sessionLog', () => ({ runWithPurpose: (_: string, fn: () => unknown) => fn() }));
vi.mock('../decisions/response', () => ({ decisionResponseGuidance: guidance }));
vi.mock('../routes/library', () => ({
  loadSettings: async () => s.settings, loadPersonas: async () => [{ id: 'p', name: 'Sam', description: '' }],
  loadPreset: async () => s.preset, loadCharacter: async () => s.card, loadLorebook: async () => null,
}));
const meta = { id: 'chat', characterId: 'maya', personaId: 'p', variables: {} };
vi.mock('../routes/chats', () => ({
  loadChatMeta: async () => { if (s.deleted) throw new Error('gone'); return structuredClone(meta); },
  loadMessages: async () => structuredClone(s.messages),
  saveMessages: async (_: string, m: any[]) => { s.messages = structuredClone(m); }, saveChatMeta: async () => undefined,
  newMessage: (m: any) => ({ id: `r${s.messages.length}`, ts: 1, ...m }), patchChatMeta: async () => undefined,
  appendMessage: async (_: string, m: any) => { s.messages.push(structuredClone(m)); },
}));
vi.mock('../routes/timelineStore', () => ({ loadTimelineForChat: async () => ({ timeline: undefined }), saveTimeline: async () => undefined }));
vi.mock('../phone/context', () => ({
  loadStoryContext: async () => ({ chatId: 'chat', title: '', scenario: 'A harbour bar.', owner: { name: 'Sam', description: '' }, cast: [s.card],
    persona: { id: 'p', name: 'Sam', description: '' }, transcript: '', history: structuredClone(s.messages), settings: s.settings }),
  relationToOwner: async () => null, cardEssence: () => 'runs the bar',
}));
vi.mock('../retrieval/service', () => ({ archiveRetrieval: { retrieve: async (_: string, passages: unknown) => ({ passages, status: { mode: 'keyword' } }) } }));
vi.mock('../providers/contextLimits', () => ({ resolveContextLimit: async () => ({ contextTokens: 32000, maxOutputTokens: 4096, source: 'table' }) }));
vi.mock('../skills/service', () => ({ prepareSkillTurn: async () => null }));
vi.mock('../brain/store', () => ({ loadBrainIfExists: async () => null }));
vi.mock('../brain/service', () => ({ resolveCursor: () => ({ pending: 0 }), buildBrainContext: async () => null }));
vi.mock('../brain/provision', () => ({}));
vi.mock('../routes/brain', () => ({}));

import { generate } from '../routes/generate';
import { world } from '../routes/world';
import { startWorld, turnTheWorld, worldForTurn, worldWorking } from './service';
import { loadWorld, updateWorld } from './store';

let n = 0;
const line = (who: 'Sam' | 'Maya', text: string): ChatMessage => ({
  id: `m${++n}`, ts: n, text, controlledBy: who === 'Sam' ? 'human' : 'ai',
  speaker: who === 'Sam' ? { type: 'user', displayName: 'Sam' } : { type: 'character', characterId: 'maya', displayName: 'Maya' },
} as ChatMessage);
const talk = (k: number) => { for (let i = 0; i < k; i++) s.messages.push(line(i % 2 ? 'Maya' : 'Sam', `Line ${n}.`)); };

const SEED = {
  startMinute: 1200, place: 'the Lantern', present: ['Maya'],
  people: [{ name: 'Ines Duarte', role: 'courier', voice: 'clipped', want: 'a signature', secret: 'INES_SECRET', met: false }],
  castLives: [{ name: 'Maya', want: 'to sell the bar', wont: 'say she is broke', secret: 'MAYA_SECRET' }],
  threads: [{ title: 'The missing takings', truth: 'THREAD_TRUTH', involved: ['Ines'], size: 4 }],
  past: [{ what: 'Ines opened a parcel OFFSTAGE_ACT', daysAgo: 1, knownBy: ['Ines'], weight: 2 }],
};
const WILL = { minutes: 20, present: ['Maya'], tension: 2, open: true, happened: [], people: [] };
const DESTINY = 'DESTINY_TEXT Maya falls for Sam';
const isSeed = (sys: string) => sys.startsWith('You set up the world');
const isWill = (sys: string) => sys.startsWith('You keep the private lives');
let will: any; let fate: any;

async function call(router: any, method: string, path: string, over: any = {}) {
  const handler = router.stack.find((x: any) => x.route?.path === path && x.route.methods[method]).route.stack[0].handle;
  const out = { status: 200, json: null as any, events: [] as string[] };
  await handler({ params: { chatId: 'chat', ...over.params }, query: over.query ?? {}, body: over.body ?? {} }, {
    writableEnded: false, status(c: number) { out.status = c; return this; }, json(v: unknown) { out.json = v; return this; },
    setHeader() {}, flushHeaders() {}, on() {}, once() {}, off() {}, write(v: string) { out.events.push(v); }, end() { this.writableEnded = true; },
  });
  return out;
}
const reply = (body: any = {}) => call(generate, 'post', '/generate', { body: { chatId: 'chat', ...body } });
const sent = () => s.sent.map((m: any) => m.content).join('\n');
const settled = () => vi.waitFor(() => expect(worldWorking('chat')).toBe(false));

beforeEach(async () => {
  await settled();
  s.files.clear(); s.messages = []; s.deleted = false; s.sent = null; s.reply = 'The door opens. "Is this the place?" Ines asks.'; will = WILL; fate = { cue: null };
  s.card = parseCard(JSON.stringify({ name: 'Maya', description: 'Runs a bar.' }), 'maya');
  s.preset = { ...defaultPreset(), max_context: 32000, max_tokens: 512 };
  s.settings = { textConnection: { provider: 'custom', model: 'main' }, utilityConnection: { provider: 'custom', model: 'helper' }, activePresetId: 'p', activePersonaId: 'p', globalLorebooks: [],
    wiSettings: { depth: 4, budgetPercent: 25, recursive: false, caseSensitive: false, matchWholeWords: false, maxRecursionSteps: 3 }, brain: { enabled: false }, worldAutoStart: false };
  guidance.mockReset().mockResolvedValue('');
  llm.generateOnce.mockReset().mockImplementation(async (_c: unknown, sys: string) => JSON.stringify(isSeed(sys) ? SEED : isWill(sys) ? will : fate));
  llm.generateText.mockReset().mockImplementation(async (_c: unknown, messages: unknown) => {
    s.sent = messages;
    return { deltas: (async function* () { yield s.reply; })(), abort() {} };
  });
});

describe('hands and passes at the same time', () => {
  /** Holds the next WILL call until released. */
  const hold = () => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const was = llm.generateOnce.getMockImplementation()!;
    llm.generateOnce.mockImplementation(async (...a: any[]) => { if (isWill(a[1])) await gate; return was(...a); });
    return () => release();
  };
  const ines = async () => Object.values((await worldForTurn('chat', s.messages))!.state.people).filter((p) => p.name.startsWith('Ines'));

  it('keeps an edit made while a pass was thinking', async () => {
    talk(4); await startWorld('chat'); await turnTheWorld('chat'); talk(4);
    const [who] = await ines();
    will = { ...WILL, people: [{ name: 'Ines Duarte', want: 'to be paid' }] };
    const release = hold();
    const passing = turnTheWorld('chat');
    await vi.waitFor(() => expect(worldWorking('chat')).toBe(true));
    await call(world, 'delete', '/world/:chatId/people/:id', { params: { id: who.id } });
    release(); await passing;
    expect(await ines()).toEqual([]);
  });
  it('knows a promoted walk-on again after the promotion is rolled back', async () => {
    talk(4); await startWorld('chat'); await turnTheWorld('chat');
    s.card = parseCard(JSON.stringify({ name: 'Ines Duarte' }), 'ines');
    talk(4); await turnTheWorld('chat');
    expect((await ines()).map((p) => p.id)).toEqual([castId('ines')]);
  });
  it('never shows what the model wrote when it cannot be read', async () => {
    talk(2);
    llm.generateOnce.mockImplementation(async () => '{"threads": THREAD_TRUTH');
    const out = await call(world, 'post', '/world/:chatId/start');
    expect(out.status).toBe(502);
    expect(JSON.stringify(out.json)).not.toContain('THREAD_TRUTH');
  });
});

describe('the life of a world', () => {
  it('starts by itself only in a fresh chat, and only if allowed', async () => {
    talk(2); await turnTheWorld('chat'); expect(await loadWorld('chat')).toBeNull();
    s.settings.worldAutoStart = undefined;
    talk(14); await turnTheWorld('chat'); expect(await loadWorld('chat')).toBeNull();
    s.messages = s.messages.slice(0, 4); await turnTheWorld('chat');
    expect((await loadWorld('chat'))!.base.people[castId('maya')]).toMatchObject({ want: 'to sell the bar' });
  });
  it('does not leave a world behind for a chat deleted while it was being made', async () => {
    talk(2); s.deleted = true;
    await expect(startWorld('chat')).rejects.toThrow();
    expect(await loadWorld('chat')).toBeNull();
  });
  it('makes no call until enough has happened, then moves once', async () => {
    talk(2); await startWorld('chat'); llm.generateOnce.mockClear();
    await turnTheWorld('chat'); expect(llm.generateOnce).not.toHaveBeenCalled();
    talk(2); await turnTheWorld('chat');
    const calls = llm.generateOnce.mock.calls.length;
    expect(calls).toBeGreaterThan(0); expect(calls).toBeLessThanOrEqual(2);
    expect((await loadWorld('chat'))!.ticks).toHaveLength(1);
    await turnTheWorld('chat'); expect(llm.generateOnce).toHaveBeenCalledTimes(calls);
    expect((await worldForTurn('chat', s.messages))!.state.clock).toBe(1220);
    expect((await worldForTurn('chat', s.messages.slice(0, 2)))!.state.clock).toBe(1200);
  });
  it('records a failure, spares the story and tries again later', async () => {
    talk(4); await startWorld('chat');
    llm.generateOnce.mockRejectedValueOnce(new Error('model down'));
    await turnTheWorld('chat');
    expect(await loadWorld('chat')).toMatchObject({ ticks: [], error: { message: 'model down' } });
    await turnTheWorld('chat');
    const f = (await loadWorld('chat'))!;
    expect(f.ticks).toHaveLength(1); expect(f.error).toBeUndefined();
  });
  it('lets time pass for everybody and opens on something', async () => {
    talk(4); await startWorld('chat');
    will = { people: [{ name: 'Ines', did: { what: 'Ines quit her job', weight: 2 } }, { name: 'Maya', did: { what: 'Maya signed the papers', weight: 2 } }] };
    fate = { cue: { what: 'Ines is sitting on the bar steps with a box', person: 'Ines', weight: 2 } };
    const r = await call(world, 'post', '/world/:chatId/skip', { body: { span: 'tomorrow' } });
    expect(r.json.cueId).toBeTruthy();
    expect(r.json.view.time).toBe('08:30');
    expect(r.json.view.events).toEqual([]);
    const open = await call(world, 'get', '/world/:chatId', { query: { curtain: '1' } });
    expect(open.json.events.map((e: any) => e.what)).toEqual(expect.arrayContaining(['Ines quit her job', 'Maya signed the papers']));
  });
});

describe('what the player may see', () => {
  it('keeps the curtain closed unless asked', async () => {
    talk(4); await startWorld('chat');
    await call(world, 'post', '/world/:chatId/destinies', { body: { text: DESTINY } });
    const shut = JSON.stringify((await call(world, 'get', '/world/:chatId')).json);
    expect(shut).not.toMatch(/SECRET|THREAD_TRUTH|OFFSTAGE_ACT|Ines|sell the bar/);
    expect(shut).toContain('DESTINY_TEXT');
    expect(JSON.stringify((await call(world, 'get', '/world/:chatId', { query: { curtain: '1' } })).json)).toMatch(/THREAD_TRUTH/);
  });
});

describe('replies inside a world', () => {
  const cue = { id: 'c9', kind: 'arrival' as const, what: 'A courier comes in with a parcel', personId: 'p1', weight: 2 as const, delivery: 'beat' as const, madeAt: 2 };
  async function ready() {
    talk(4); await startWorld('chat');
    await call(world, 'post', '/world/:chatId/destinies', { body: { text: DESTINY, strength: 'bound' } });
    await updateWorld('chat', (f: WorldFile) => ({ ...f, base: { ...f.base, cues: [cue] } }));
  }

  it('gives the lead their own life and nothing they could not know', async () => {
    await ready(); talk(1); await reply();
    expect(sent()).toContain('to sell the bar'); expect(sent()).toContain('MAYA_SECRET');
    expect(sent()).not.toMatch(/INES_SECRET|THREAD_TRUTH|OFFSTAGE_ACT|DESTINY_TEXT|parcel/);
  });
  it('never puts her private life in a narrator turn or the player\'s own draft', async () => {
    await ready();
    for (const body of [{ speakerId: '__narrator__' }, { generationType: 'suggest_user', hint: 'say hi' }]) {
      await reply(body);
      expect(sent()).not.toMatch(/SECRET|THREAD_TRUTH|DESTINY_TEXT|sell the bar/);
    }
  });
  it('changes no prompt when there is no world, or it is switched off', async () => {
    talk(5); await reply(); const without = structuredClone(s.sent);
    s.messages = s.messages.slice(0, 5); await startWorld('chat');
    await call(world, 'patch', '/world/:chatId', { body: { enabled: false } });
    await reply();
    expect(s.sent).toEqual(without);
  });
  it('drops stock decision guidance only while a world is running', async () => {
    s.settings.decisionsEnabled = true; talk(5); await reply();
    expect(guidance).toHaveBeenCalledOnce();
    s.messages = s.messages.slice(0, 5); await startWorld('chat'); await reply();
    expect(guidance).toHaveBeenCalledOnce();
  });
  it('delivers an event once, marks it, and lets the walk-on answer afterwards', async () => {
    await ready();
    expect((await call(world, 'get', '/world/:chatId/next')).json).toEqual({ cueId: 'c9' });
    await reply({ speakerId: '__narrator__', world: { cueId: 'c9' } });
    expect(sent()).toContain('A courier comes in with a parcel');
    expect(sent()).toContain('Only Ines Duarte may speak');
    expect(sent()).not.toMatch(/INES_SECRET|DESTINY_TEXT|MAYA_SECRET/);
    expect(s.messages.at(-1)).toMatchObject({ text: s.reply, extra: { world: { cueId: 'c9', personId: 'p1' } } });
    expect((await call(world, 'get', '/world/:chatId/next')).json).toEqual({});
    s.messages.push(line('Sam', 'And who are you?'));
    expect((await call(world, 'get', '/world/:chatId/next')).json).toEqual({ personId: 'p1', name: 'Ines Duarte', leadToo: false });
    const again = await reply({ speakerId: '__narrator__', world: { cueId: 'c9' } });
    expect(again).toMatchObject({ status: 409, json: { code: 'world_stale' } });
  });
  it('can rewrite an event that has already played', async () => {
    await ready(); await reply({ speakerId: '__narrator__', world: { cueId: 'c9' } });
    s.reply = '"Sign here," Ines says.';
    const r = await reply({ speakerId: '__narrator__', mode: 'swipe', targetMessageId: s.messages.at(-1).id });
    expect(r.status).toBe(200);
    expect(sent()).toContain('A courier comes in with a parcel');
    expect(s.messages.at(-1)).toMatchObject({ text: s.reply, extra: { world: { cueId: 'c9' } } });
  });
});
