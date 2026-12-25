/** The mind end to end on synthetic storage and scripted models: no disk, no network. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCard } from '../../shared/codec/card';
import type { ChatMessage } from '../../shared/types';

const s = vi.hoisted(() => ({ files: new Map<string, unknown>(), answers: null as any, asked: [] as any[], life: '' as string }));
const llm = vi.hoisted(() => ({ generateOnce: vi.fn() }));
vi.mock('../storage', () => ({
  dirs: { minds: '/m' }, readJson: async (f: string, or: unknown) => (s.files.has(f) ? structuredClone(s.files.get(f)) : or),
  writeJsonAtomic: async (f: string, d: unknown) => { s.files.set(f, structuredClone(d)); }, sanitizeId: (x: string) => x,
}));
vi.mock('node:fs/promises', () => ({ default: { mkdir: async () => undefined, rm: async (f: string) => { s.files.delete(f); } } }));
vi.mock('../providers/text', () => llm);
vi.mock('../providers/router', () => ({ utilityConnection: () => ({}) }));
const older = vi.hoisted(() => ({ brain: null as any }));
vi.mock('../brain/store', () => ({ loadBrainIfExists: async () => { if (older.brain === 'broken') throw new Error('unreadable'); return older.brain; } }));
vi.mock('../lib/sessionLog', () => ({ runWithPurpose: (_: string, fn: () => unknown) => fn() }));
vi.mock('../providers/decisions', () => ({ requestDecision: async (_: unknown, req: any) => { s.asked.push(req); return s.answers; } }));

import { emptyBrain } from '../../shared/brain/defaults';
import { neutralBody } from '../../shared/psyche/defaults';
import { formLife, mindForTurn, mindNow, momentsAsk, natureOf, outsideOf, readMoments } from './service';
import { addPercepts, loadPercepts } from './store';

let n = 0;
const line = (who: 'Sam' | 'Kit', text: string): ChatMessage => ({
  id: `m${++n}`, ts: n, text, controlledBy: who === 'Sam' ? 'human' : 'ai',
  speaker: who === 'Sam' ? { type: 'user', displayName: 'Sam' } : { type: 'character', characterId: 'kit', displayName: 'Kit' },
} as ChatMessage);
const LIFE = JSON.stringify({
  age: 33, temperament: { anger: 0.6 }, power: 0.8, portrait: { attacked: 'attack' }, outlook: { peopleHarm: 0.8 },
  life: [
    { age: 8, often: 3, gist: 'Their stepfather hit them, and going quiet did not stop it.', cues: ['struck', 'raised_voice'], did: 'freeze', outcome: -0.6, source: 'card' },
    { age: 16, often: 1, gist: 'They broke his jaw and he never touched them again.', cues: ['struck', 'cornered'], did: 'attack', outcome: 1, source: 'card' },
    { age: 20, often: 3, gist: 'A coach praised them.', cues: ['praised'], did: 'solve', outcome: 0.8, source: 'inferred' },
  ],
});
let k = 0;
const newCard = () => parseCard(JSON.stringify({ name: 'Kit', description: `A bouncer. ${++k}` }), 'kit');
const on = { decisionsEnabled: true, brain: { enabled: true } } as any;
const off = { decisionsEnabled: false, brain: { enabled: true } } as any;
const saw = (cues: Record<string, number>, did?: string) => ({ answers: { ...Object.fromEntries(Object.entries(cues).map(([id, v]) => [id, { type: 'noul', noul: v }])), ...(did ? { did: { type: 'choice', choice: did, confidence: 1, probabilities: {} } } : {}) } });

beforeEach(() => { s.files.clear(); s.asked = []; s.answers = null; llm.generateOnce.mockReset().mockResolvedValue(LIFE); });

describe('the life', () => {
  it('is written once per character and reused in every chat', async () => {
    const card = newCard();
    expect((await natureOf(card)).formed).toBe(false);
    await Promise.all([formLife(off, card), formLife(off, card)]);
    await formLife(off, card);
    expect(llm.generateOnce).toHaveBeenCalledTimes(1);
    expect((await natureOf(card)).formed).toBe(true);
  });
  it('is written again when the card is rewritten', async () => {
    const card = newCard(); await formLife(off, card);
    expect((await natureOf({ ...card, description: 'A baker.' })).formed).toBe(false);
  });
  it('does not keep asking a model that cannot do it, and never says anything invented meanwhile', async () => {
    const card = newCard(); llm.generateOnce.mockResolvedValue('sorry');
    await formLife(off, card); await formLife(off, card);
    expect(llm.generateOnce).toHaveBeenCalledTimes(1);
    expect((await mindForTurn(off, 'c', card, [line('Sam', 'I shove you against the wall.')]))!.text).toBe('');
  });
});

describe('a turn', () => {
  it('reads the message once, then acts out of the past it wakes', async () => {
    const card = newCard(); await formLife(on, card);
    const chat = [line('Sam', 'I shove you into the corner.')];
    s.answers = saw({ struck: 0.9, cornered: 0.95, praised: 0.05 });
    const m = (await mindForTurn(on, 'c', card, chat))!;
    expect(m.now!.odds[0][0]).toBe('attack');
    expect(m.text).toContain('stepfather');
    expect(m.now!.odds[0][1]).toBeGreaterThan(0.5);
    await vi.waitFor(async () => expect((await loadPercepts('c')).people.kit?.[chat[0].id]?.rough).toBeUndefined());
    // A swipe is the same moment: no second question, same person.
    const again = (await mindForTurn(on, 'c', card, chat))!;
    expect(s.asked).toHaveLength(1);
    expect(again.text).toBe(m.text);
  });
  it('asks nobody when the decision model is off, and leaves the reading to the writer', async () => {
    const card = newCard(); await formLife(off, card); llm.generateOnce.mockClear();
    const m = (await mindForTurn(off, 'c', card, [line('Sam', 'I shove you into the corner.')]))!;
    expect(s.asked).toHaveLength(0);
    expect(llm.generateOnce).not.toHaveBeenCalled();
    expect(m.text).toContain('whenever one of these');
  });
  it('sends the decision model only the last few lines, never the card or the past', async () => {
    const card = newCard(); await formLife(on, card);
    await mindForTurn(on, 'c', card, [...Array.from({ length: 12 }, (_, i) => line(i % 2 ? 'Kit' : 'Sam', `line ${i}`)), line('Sam', 'Hey.')]);
    const sent = JSON.stringify(s.asked[0]);
    expect(sent).not.toContain('stepfather'); expect(sent).not.toContain('bouncer'); expect(sent).not.toContain('line 2');
    // Must stay under the decision client's hard limit even with long messages.
    s.asked = [];
    await mindForTurn(on, 'd', card, [line('Sam', 'x'.repeat(9000)), line('Kit', 'y'.repeat(9000)), line('Sam', 'z'.repeat(9000))]);
    expect(Buffer.byteLength(JSON.stringify(s.asked[0]))).toBeLessThan(22_000);
  });
});

describe('one person, not two systems', () => {
  const remembers = (trust: number, extra: object = {}) => {
    const b = emptyBrain('one', 'kit', 'Kit');
    b.people.sam = { key: 'sam', displayName: 'Sam', trust, affection: trust, fear: 0, respect: 0, resentment: Math.max(0, -trust), debt: 0, familiarity: 0.9, model: '', interactions: 12, firstMetAt: 1, lastSeenAt: 2 };
    return Object.assign(b, extra);
  };
  const who = { key: 'sam', name: 'Sam' };
  it('lets memory of a person change how the same words land', async () => {
    llm.generateOnce.mockResolvedValue(LIFE);
    const card = newCard();
    await formLife(on, card);
    s.answers = saw({ asked_open: 0.9 });
    const history = [line('Sam', 'Tell me what is really going on with you.')];
    const opens = async (brain: any) => { older.brain = brain; const m = await mindNow('one-mind', card, history); return m.now!.odds.filter(([r]) => r === 'open_up' || r === 'reach_out').reduce((x, [, p]) => x + p, 0); };
    older.brain = null;
    await mindForTurn(on, 'one-mind', card, history);
    await vi.waitFor(async () => expect(Object.keys((await loadPercepts('one-mind')).people.kit ?? {})).toHaveLength(1));
    const [friend, enemy, stranger] = [await opens(remembers(0.9)), await opens(remembers(-0.9)), await opens(null)];
    expect(friend).toBeGreaterThan(enemy * 1.5);
    expect(stranger).toBeLessThan(friend);
    expect(await opens('broken')).toBe(stranger);
    older.brain = null;
  });
  it('reaches the writer with the decision assistant off too', async () => {
    llm.generateOnce.mockResolvedValue(LIFE);
    const card = newCard();
    await formLife(off, card);
    const history = [line('Sam', 'The rain has stopped.')];
    const text = async (brain: any) => { older.brain = brain; const t = (await mindForTurn(off, 'skimmed', card, history))!.text; older.brain = null; return t; };
    const aim = (kind: string) => remembers(0, { intention: { kind, text: 'x', urgency: 1, ttl: 5 } });
    expect(await text(remembers(0.9))).toContain('with Sam now');
    expect(await text(remembers(0.9))).not.toBe(await text(remembers(-0.9)));
    expect(await text(aim('confront'))).not.toBe(await text(aim('conceal')));
  });
  it('leaves an ordinary day alone, and lets go of a purpose that has run out', () => {
    const plain = outsideOf(remembers(0, { psyche: { body: neutralBody() } }), who)!;
    expect(plain.strength).toBe(1);
    expect(outsideOf(remembers(0, { intention: { kind: 'confront', text: 'x', urgency: 0.9, ttl: 0 } }), who)!.goal).toBeUndefined();
    expect(outsideOf(remembers(0, { intention: { kind: 'confront', text: 'x', urgency: 0.9, ttl: 3 } }), who)!.goal).toMatchObject({ kind: 'confront' });
    expect(outsideOf(null, who)).toBeUndefined();
  });
});

describe('the memory pass corrects the skim', () => {
  it('replaces a rough reading, and is not replaced by one', async () => {
    const card = newCard(); await formLife(off, card);
    const chat = [line('Sam', 'I laugh. "Punch? No, the fruit kind."'), line('Kit', 'I pour some.')];
    await mindForTurn(off, 'c', card, chat);
    await vi.waitFor(async () => expect((await loadPercepts('c')).people.kit).toBeTruthy());
    await addPercepts('c', 'kit', readMoments([{ id: chat[0].id, c: ['play', 'nonsense'] }, { id: chat[1].id, d: 'solve' }, { id: 'gone', c: ['struck'] }], chat, card));
    expect((await loadPercepts('c')).people.kit[chat[0].id].c).toEqual({ play: 0.85 });
    await mindForTurn(off, 'c', card, chat);
    await new Promise((r) => setTimeout(r, 5));
    expect((await loadPercepts('c')).people.kit[chat[0].id].c).toEqual({ play: 0.85 });
    expect((await loadPercepts('c')).people.kit[chat[1].id].d).toBe('solve');
  });
  it('survives nonsense and ignores a reading of words that have since changed', async () => {
    const card = newCard(); await formLife(off, card);
    expect(readMoments('x', [], card)).toEqual({});
    expect(readMoments([null, { id: 3 }, {}], [], card)).toEqual({});
    const m = line('Sam', 'I hit you.');
    await addPercepts('c', 'kit', readMoments([{ id: m.id, c: ['struck'] }], [m], card));
    expect((await mindNow('c', card, [{ ...m, text: 'Nice hat.' }])).now!.threat).toBe(0);
  });
  it('costs little', () => expect(momentsAsk('Kit').length).toBeLessThan(1700));
});
