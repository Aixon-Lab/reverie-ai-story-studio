import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import { readNature, roughNature } from './chip';
import { composeMind, habits } from './compose';
import { CUES, likeness, noticeLocally } from './cues';
import { blankMind, grow, learn, probe, react, rest } from './engine';
import { liveThrough, perceptHash, type Percepts } from './live';
import type { LifeEvent, MindState, Nature, Response, Temperament } from './types';

const ZERO: Temperament = { fear: 0, anger: 0, approach: 0, sociability: 0, control: 0, sensitivity: 0 };
const nature = (life: Partial<LifeEvent>[], over: Partial<Nature> = {}, t: Partial<Temperament> = {}): Nature => ({
  version: 1, age: 32, power: 0.5, upbringing: { anger: 0, fear: 0, need: 0, affection: 0, obedience: 0 },
  life: life.map((e, i) => ({ id: `l${i}`, often: 1, gist: 'something', source: 'card', cues: [], age: 8, ...e }) as LifeEvent), ...over, temperament: { ...ZERO, ...t },
});
const c = (id: string, strength = 1) => ({ id, strength });
const beaten: Partial<LifeEvent> = { age: 7, often: 3, gist: 'Their father beat them when he drank', cues: [c('struck'), c('raised_voice')], support: 0, context: 'father' };
const shoved = [c('cornered'), c('struck', 0.7)];
const does = (n: Nature, cues = shoved, state = grow(n)) => react(state, n, { cues }).odds[0][0];
const threat = (s: MindState, n: Nature, id: string, context?: string) => react(s, n, { cues: [c(id)], context }).threat;

describe('the same childhood, different people', () => {
  const quiet = nature([{ ...beaten, did: 'freeze', outcome: 0.5 }]);
  const fought = nature([{ ...beaten, did: 'freeze', outcome: -0.4 }, { age: 15, often: 2, gist: 'They hit back and it stopped', cues: [c('struck'), c('cornered')], did: 'attack', outcome: 1, context: 'father' }]);

  it('makes one who freezes and one who swings, by what happened next', () => {
    expect(does(quiet)).toBe('freeze');
    expect(does(fought)).toBe('attack');
    expect(react(grow(fought), fought, { cues: shoved }).feeling).toBe('anger');
    expect(react(grow(quiet), quiet, { cues: shoved }).feeling).toBe('fear');
  });
  it('makes different people of the same events when they were born different', () => {
    const same = { ...beaten, outcome: -0.5 };
    expect(['attack', 'assert']).toContain(does(nature([same], {}, { anger: 0.8, fear: -0.6 })));
    expect(['appease', 'freeze', 'escape']).toContain(does(nature([same], {}, { anger: -0.4, fear: 0.8 })));
  });
  it('sizes up who it is dealing with', () => {
    const attack = (extra: string) => react(grow(fought), fought, { cues: [...shoved, c(extra)] }).odds.find(([r]) => r === 'attack')![1];
    expect(attack('has_upper_hand')).toBeGreaterThan(attack('outmatched') + 0.2);
  });
  it('makes many kinds of adult out of one kind of childhood', () => {
    // 2,000 people, each beaten in the same way, differing only in birth and in what their own reactions brought them.
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const pm = () => rnd() * 2 - 1;
    const ways: Response[] = ['freeze', 'appease', 'escape', 'attack', 'assert', 'mask', 'reach_out', 'deflect'];
    const seen = new Map<string, number>(); let angry = 0;
    for (let i = 0; i < 2000; i++) {
      const p = nature([{ ...beaten, did: ways[Math.floor(rnd() * 8)], outcome: pm() }, { age: 14, often: 2, cues: [c('struck'), c('cornered')], did: ways[Math.floor(rnd() * 8)], outcome: pm(), context: 'father' }],
        { power: rnd() }, { fear: pm(), anger: pm(), approach: pm(), sociability: pm(), control: pm(), sensitivity: pm() });
      const top = does(p); seen.set(top, (seen.get(top) ?? 0) + 1);
      if (top === 'attack') angry++;
    }
    if (process.env.MIND_SHOW) console.log([...seen].sort((a, b) => b[1] - a[1]).map(([r, k]) => `${r} ${(k / 20).toFixed(0)}%`).join(', '));
    expect(seen.size).toBeGreaterThanOrEqual(7);
    expect(Math.max(...seen.values())).toBeLessThan(2000 * 0.45);
    // Most people who were hurt do not become violent.
    expect(angry).toBeLessThan(2000 * 0.35); expect(angry).toBeGreaterThan(2000 * 0.05);
  }, 30_000);
  it('is softened by one person who was safe', () => {
    const gran = nature([{ ...beaten, did: 'freeze', outcome: 0.5 }, { age: 12, often: 3, cues: [c('comforted'), c('held')], did: 'open_up', outcome: 0.9, support: 1, context: 'gran' }]);
    expect(does(quiet, [c('held')])).toBe('withdraw');
    expect(does(gran, [c('held')])).toBe('open_up');
  });
  it('carries over to what resembles it, and not to everything', () => {
    const s = grow(quiet); const plain = nature([]); const p = grow(plain);
    expect(threat(s, quiet, 'raised_voice')).toBeGreaterThan(threat(p, plain, 'raised_voice') + 0.2);
    expect(Math.abs(threat(s, quiet, 'teased') - threat(p, plain, 'teased'))).toBeLessThan(0.1);
  });
  it('is held in by upbringing', () => {
    const base = { ...beaten, did: 'assert' as Response, outcome: 0.3 };
    const odds = (n: Nature) => react(grow(n), n, { cues: [c('ordered'), c('authority')] }).odds.find(([r]) => r === 'assert')![1];
    const u = { fear: 0, need: 0, affection: 0 };
    expect(odds(nature([base], { upbringing: { ...u, anger: -1, obedience: 1 } }))).toBeLessThan(odds(nature([base], { upbringing: { ...u, anger: 1, obedience: -1 } })));
  });
});

describe('fear, as it is learned and unlearned', () => {
  const n = nature([]);
  const scared = () => { const s = grow(n); for (let i = 0; i < 4; i++) learn(s, n, { cues: [c('raised_voice')], harm: 0.9, context: 'boss' }); return s; };
  const calm = (s: MindState, times: number, context: string) => { for (let i = 0; i < times; i++) learn(s, n, { cues: [c('raised_voice')], harm: 0, support: 1, context }); };

  it('grows with harm and fades with safety, but slower than it came', () => {
    const s = scared(); const high = threat(s, n, 'raised_voice', 'boss');
    calm(s, 1, 'boss'); expect(threat(s, n, 'raised_voice', 'boss')).toBeGreaterThan(high * 0.6);
    calm(s, 10, 'boss'); expect(threat(s, n, 'raised_voice', 'boss')).toBeLessThan(high * 0.5);
  });
  it('returns with somebody else (renewal)', () => {
    const s = scared(); calm(s, 12, 'boss');
    expect(threat(s, n, 'raised_voice', 'stranger')).toBeGreaterThan(threat(s, n, 'raised_voice', 'boss') + 0.2);
  });
  it('returns with time (spontaneous recovery)', () => {
    const s = scared(); calm(s, 12, 'boss'); const low = threat(s, n, 'raised_voice', 'boss');
    rest(s, 20); rest(s, 20);
    expect(threat(s, n, 'raised_voice', 'boss')).toBeGreaterThan(low + 0.1);
  });
  it('returns after one new shock (reinstatement)', () => {
    const s = scared(); calm(s, 12, 'boss'); const low = threat(s, n, 'raised_voice', 'boss');
    learn(s, n, { cues: [c('raised_voice')], harm: 1, context: 'boss' });
    expect(threat(s, n, 'raised_voice', 'boss')).toBeGreaterThan(low + 0.2);
  });
  it('does not make anybody feel helpless to be treated kindly', () => {
    const s = blankMind(n); const was = s.beliefs.iCan.p;
    for (let i = 0; i < 40; i++) learn(s, n, { cues: [c('comforted')], harm: 0, did: i % 2 ? 'open_up' : 'deflect', outcome: 0.3 });
    expect(s.beliefs.iCan.p).toBeGreaterThanOrEqual(was);
  });
  it('outlives its cause in somebody who always leaves', () => {
    const after = (did: Response) => { const s = scared(); for (let i = 0; i < 10; i++) learn(s, n, { cues: [c('raised_voice')], harm: 0, did, outcome: 0.3, context: 'boss' }); return threat(s, n, 'raised_voice', 'boss'); };
    expect(after('escape')).toBeGreaterThan(after('assert') + 0.2);
  });
  it('marks a child more than an adult', () => {
    const once = (age: number) => { const s = grow(n); learn(s, n, { cues: [c('raised_voice')], harm: 0.9 }, { age }); return s.assoc.raised_voice.threat; };
    expect(once(6)).toBeGreaterThan(once(40) * 1.5);
  });
});

describe('impulse and restraint', () => {
  it('holds back an impulse when rested and lets it through when worn out', () => {
    const n = nature([{ ...beaten, did: 'attack', outcome: 0.5, often: 1, age: 16 }], { upbringing: { anger: -1, fear: 0, need: 0, affection: 0, obedience: 0.5 } }, { control: 1, anger: 0.5 });
    const at = (o: Partial<MindState>) => react({ ...grow(n), arousal: 0.1, stress: 0.1, spent: 0, ...o }, n, { cues: [c('humiliated')] });
    const p = (r: ReturnType<typeof at>) => r.odds.find(([x]) => x === 'attack')![1];
    expect(p(at({ stress: 1, spent: 1, arousal: 1 }))).toBeGreaterThan(p(at({})));
  });
  it('stays finite whatever it is given', () => {
    const n = nature([]); const s = grow(n);
    learn(s, n, { cues: [{ id: 'nope', strength: 9 }, { id: 'struck', strength: NaN }], harm: NaN, did: 'attack', outcome: Infinity });
    for (const v of react(s, n, { cues: [c('struck', NaN)] }).odds) expect(Number.isFinite(v[1])).toBe(true);
  });
});

describe('the chip', () => {
  const raw = {
    age: 30, temperament: { fear: 9 }, power: 0.7,
    life: [{ age: 6, often: 3, gist: 'A.', cues: ['raised_voice', 'made_up'], did: 'freeze', outcome: 0.4, source: 'card' }, { age: 9, gist: 'B.', cues: ['praised'] },
      { age: 14, gist: 'C.', cues: ['won'] }, { age: 13, gist: 'D.', cues: ['desire'] }, { age: 20, gist: '', cues: ['won'] }],
    portrait: { mocked: 'deflect', comforted: 'withdraw', ordered: 'dance' },
  };
  it('keeps what is usable and drops the rest', () => {
    const n = readNature(raw)!;
    expect(n.temperament.fear).toBe(1);
    expect(n.life.map((e) => e.gist)).toEqual(['A.', 'B.', 'C.']);
    expect(n.life[0].cues.map((x) => x.id)).toEqual(['raised_voice']);
    expect(n.portrait).toEqual({ mocked: 'deflect', comforted: 'withdraw' });
    expect(readNature({ life: [] })).toBeNull();
    expect(readNature('x')).toBeNull();
  });
  it('grows somebody who acts like the card, for any answer the card could give', () => {
    const base = readNature(raw)!;
    let hit = 0; let all = 0;
    for (const p of ['attacked', 'mocked', 'ordered', 'rejected', 'comforted', 'praised'] as const) for (const r of ['attack', 'assert', 'freeze', 'appease', 'mask', 'withdraw', 'deflect', 'open_up'] as const) {
      const n = { ...base, portrait: { [p]: r } }; all++;
      if (react(grow(n), n, { cues: probe(p) }).odds[0][0] === r) hit++;
    }
    expect(hit / all).toBeGreaterThan(0.95);
  });
  it('has somebody to be before the life is written', () => {
    const n = roughNature({ name: 'X', description: 'A shy, timid, kind clerk.', tags: [] } as any);
    expect(habits(n, grow(n)).length).toBeGreaterThan(3);
  });
});

describe('the story keeps shaping them', () => {
  let k = 0;
  const say = (text: string, own = false): ChatMessage => ({ id: `m${++k}`, ts: k, text, controlledBy: own ? 'ai' : 'human', speaker: own ? { type: 'character', characterId: 'x', displayName: 'Ren' } : { type: 'user', displayName: 'Sam' } } as ChatMessage);
  const who = { id: 'x', name: 'Ren' };
  const n = nature([{ age: 10, cues: [c('praised')] }]);
  const read = (ms: ChatMessage[], f: (m: ChatMessage, i: number) => Partial<Percepts[string]>): Percepts => Object.fromEntries(ms.map((m, i) => [m.id, { h: perceptHash(m.text), c: {}, ...f(m, i) }]));

  const fight = Array.from({ length: 24 }, (_, i) => say(i % 2 ? 'Ren.' : 'You.', i % 2 === 1));
  const abused = read(fight, (_, i) => (i % 2 ? { d: 'freeze' } : { c: { raised_voice: 0.9, humiliated: 0.9 } }));
  const next = [...fight, say('Come here.')];
  const last = next.at(-1)!;
  const withNext = (p: Percepts, cues: Record<string, number>): Percepts => ({ ...p, [last.id]: { h: perceptHash(last.text), c: cues } });

  it('teaches fear of whoever caused it', () => {
    const before = liveThrough(n, [last], withNext({}, { raised_voice: 0.9 }), who).now!;
    const after = liveThrough(n, next, withNext(abused, { raised_voice: 0.9 }), who).now!;
    expect(after.threat).toBeGreaterThan(before.threat + 0.15);
    expect(after.because).toBeTruthy();
  });
  it('unwinds when those messages are rewritten', () => {
    const edited = next.map((m, i) => (i < 24 && i % 2 === 0 ? { ...m, text: 'Nice weather.' } : m));
    const kept = liveThrough(n, edited, withNext(abused, { raised_voice: 0.9 }), who);
    expect(kept.state.assoc.raised_voice?.threat ?? 0).toBe(0);
  });
  it('is the same person every time the same story is read', () => {
    expect(liveThrough(n, next, abused, who)).toEqual(liveThrough(n, next, abused, who));
  });
  it('has nothing pending once they have answered', () => {
    expect(liveThrough(n, fight, abused, who).now).toBeNull();
  });
  it('reads thousands of messages quickly', () => {
    const long = Array.from({ length: 4000 }, (_, i) => say(i % 2 ? 'I step back.' : 'He shouts and laughs at you.', i % 2 === 1));
    const t = performance.now();
    liveThrough(n, long, {}, who);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('what the writer is told', () => {
  const n = nature([{ ...beaten, did: 'freeze', outcome: 0.5 }]);
  const s = grow(n);
  it('says what they do and what it woke, never a number or a term', () => {
    const now = react(s, n, { cues: [c('raised_voice')] });
    const text = composeMind({ name: 'Ren', nature: n, state: s, now });
    expect(text).toContain('Their father beat them when he drank');
    expect(text).not.toMatch(/\d|threat|arousal|cue|policy/i);
    expect(text.length).toBeLessThan(1100);
  });
  it('hands over the pattern instead of a verdict when the message was only skimmed', () => {
    const text = composeMind({ name: 'Ren', nature: n, state: s, now: react(s, n, { cues: [c('struck')] }), rough: true });
    expect(text).toContain('shouted at');
    expect(text).not.toContain('In the body first');
  });
});

describe('noticing', () => {
  it('finds the plain cases', () => {
    expect(noticeLocally('He slaps you across the face.')).toHaveProperty('struck');
    expect(noticeLocally("It's okay, I'm here.")).toHaveProperty('comforted');
    expect(noticeLocally('Pass the salt.')).toEqual({});
  });
  it('keeps safety and danger apart however alike they feel', () => {
    expect(likeness('held', 'restrained')).toBe(0);
    for (const a of CUES) for (const b of CUES) expect(likeness(a.id, b.id)).toBeCloseTo(likeness(b.id, a.id));
  });
});
