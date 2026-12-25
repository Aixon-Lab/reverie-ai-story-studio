/**
 * Is each part doing anything? Every test tells one story twice: whole, and with
 * one part taken out. The behaviour that part exists for has to be there the
 * first time and gone the second. A part that can be removed unnoticed is decoration.
 */
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import { composeMind, onMind } from './compose';
import { nightsIn } from '../world/clock';
import { adultOf, liveThrough, perceptHash, type Living, type Percepts } from './live';
import type { Part } from './inner';
import type { Nature, Response, Temperament } from './types';

const nature = (t: Partial<Temperament> = {}, over: Partial<Nature> = {}): Nature => ({
  version: 1, age: 30, power: 0.5, upbringing: { anger: 0, fear: 0, need: 0, affection: 0, obedience: 0 }, life: [],
  temperament: { fear: 0, anger: 0, approach: 0, sociability: 0, control: 0, sensitivity: 0, ...t }, ...over,
});
type Turn = [says: Record<string, number>, did?: Response, words?: string, by?: string];
/** Live a story, optionally without one part. */
function live(n: Nature, turns: Turn[], without?: Part): Living {
  const born = { ...n, life: [...n.life] };
  if (without) adultOf(born, [without]);
  const ms: ChatMessage[] = []; const ps: Percepts = {};
  turns.forEach(([c, did, words = '', by = 'Sam'], i) => {
    const say = (id: string, text: string, own: boolean) => ms.push({ id, ts: i, text, controlledBy: own ? 'ai' : 'human', speaker: own ? { type: 'character', characterId: 'k', displayName: 'Kit' } : { type: 'user', displayName: by } } as ChatMessage);
    say(`a${i}`, `${words} ${i}`, false); ps[`a${i}`] = { h: perceptHash(`${words} ${i}`), c };
    if (did) { say(`b${i}`, `reply ${i}`, true); ps[`b${i}`] = { h: perceptHash(`reply ${i}`), c: {}, d: did }; }
  });
  return liveThrough(born, ms, ps, { id: 'k', name: 'Kit' });
}
/** How many times likelier, in odds, so that a change near certainty counts like one near the middle. */
const times = (a: number, b: number) => (a / (1 - a + 1e-9)) / (b / (1 - b + 1e-9) + 1e-9);
const chance = (l: Living, ...r: Response[]) => l.now!.odds.filter(([x]) => r.includes(x)).reduce((n, [, p]) => n + p, 0);

describe('needs', () => {
  const met = Array.from({ length: 12 }, (): Turn => [{ comforted: 0.8, included: 0.8 }, 'open_up']);
  const starved: Turn[] = [[{ dismissed: 0.6 }, 'solve', '', 'Ann'], [{ rejected: 0.8 }, 'mask', '', 'Ann'], [{}, 'solve', '', 'Ann'], [{}, 'solve', 'three weeks later', 'Ann'], [{}, 'solve', 'three weeks later', 'Ann']];
  const offer: Turn = [{ included: 0.5, trusted: 0.3 }];
  // Same small invitation from a new person, to somebody full and somebody starved.
  const pull = (without?: Part) => chance(live(nature({ sociability: 0.5 }), [...starved, offer], without), 'open_up', 'reach_out');
  it('makes a lonely person reach for a small kindness', () => {
    expect(live(nature({ sociability: 0.5 }), [...starved, offer]).state.inner!.needs.belonging).toBeLessThan(live(nature({ sociability: 0.5 }), [...met, offer]).state.inner!.needs.belonging - 0.2);
    expect(times(pull(), pull('needs'))).toBeGreaterThan(1.5);
  });
});

describe('imagination', () => {
  // Openness has been met with warmth by one person and scorn by another.
  const n = nature();
  const history: Turn[] = Array.from({ length: 5 }, (): Turn[] => [
    [{ asked_open: 0.7 }, 'open_up', '', 'Warm'], [{ comforted: 0.8 }, 'open_up', '', 'Warm'], [{}, 'solve', '', 'Warm'],
    [{ asked_open: 0.7 }, 'open_up', '', 'Cold'], [{ humiliated: 0.8 }, 'mask', '', 'Cold'], [{}, 'solve', '', 'Cold'],
  ]).flat();
  const opens = (who: string, without?: Part) => chance(live(n, [...history, [{ asked_open: 0.7 }, undefined, '', who]], without), 'open_up', 'reach_out');
  it('answers the same question differently depending on who is asking', () => {
    expect(times(opens('Warm'), opens('Cold'))).toBeGreaterThan(4);
    // Habit, hurt and regret also know the two apart. Playing it out sharpens it.
    expect(times(opens('Warm'), opens('Cold'))).toBeGreaterThan(1.5 * times(opens('Warm', 'imagination'), opens('Cold', 'imagination')));
  });
});

const insult = { humiliated: 0.9, raised_voice: 0.6 };
/** They hit somebody they should not have, it went badly, and some time passed. */
const angry = { anger: 0.6, control: 0.5 };
const swung: Turn[] = [[{ humiliated: 0.7, raised_voice: 0.6 }, 'attack'], [{ rejected: 0.8, abandoned: 0.7 }, 'mask'], [{}, 'solve']];
const hit = (age: number) => ({ id: `l${age}`, age, often: 3 as const, gist: 'Hit whoever laughed, and they stopped.', source: 'card' as const, cues: [{ id: 'humiliated', strength: 1 }, { id: 'raised_voice', strength: 0.7 }], did: 'attack' as const, outcome: 0.9 });
const fighter = (t: Partial<Temperament>) => nature(t, { power: 0.8, life: [hit(10), hit(16), hit(24)], portrait: { mocked: 'attack', shouted_at: 'attack' } });

describe('life between scenes', () => {
  const again: Turn = [insult];
  const week: Turn = [{}, 'solve', 'four days later'];
  it('turns a regret into a resolution that holds', () => {
    const after = live(fighter(angry), [...swung, week, again]);
    expect(after.state.inner!.plans[0]).toMatchObject({ not: 'attack' });
    expect(after.now!.stage.some((s) => s.on === 'plan')).toBe(true);
    expect(times(chance(live(fighter(angry), [...swung, week, again], 'dwelling'), 'attack'), chance(after, 'attack'))).toBeGreaterThan(4);
  });
  it('needs the time: nothing is resolved in the same breath', () => {
    expect(live(fighter(angry), [...swung, again]).state.inner!.plans).toHaveLength(0);
  });
  it('leaves somebody who goes round in circles more afraid, not wiser', () => {
    const hurt: Turn[] = [[{ humiliated: 0.95 }, 'freeze'], [{}, 'solve']];
    const worrier = nature({ fear: 0.8, control: -0.5 });
    const fear = (without?: Part) => live(worrier, [...hurt, week], without).state;
    expect(fear().inner!.plans).toHaveLength(0);
    expect(fear().assoc.humiliated.threat).toBeGreaterThan(fear('dwelling').assoc.humiliated.threat + 0.03);
    expect(fear().stress).toBeGreaterThan(fear('dwelling').stress);
  });
});

describe('the stage', () => {
  const week: Turn = [{}, 'solve', 'four days later'];
  // The same insult, but now also cornered, hit and shouted at.
  const storm: Turn = [{ humiliated: 0.9, raised_voice: 0.9, struck: 0.9, cornered: 0.9 }];
  it('lets a promise to oneself slip exactly when it is needed most', () => {
    const calm = live(fighter(angry), [...swung, week, [{ humiliated: 0.6 }]]);
    const panic = live(fighter(angry), [...swung, week, storm]);
    expect(calm.now!.forgot).toBeUndefined();
    expect(panic.now!.forgot).toBeDefined();
    const roomy = live(fighter(angry), [...swung, week, storm], 'stage');
    expect(roomy.now!.forgot).toBeUndefined();
    expect(times(chance(panic, 'attack'), chance(roomy, 'attack'))).toBeGreaterThan(2);
  });
});

describe('knowing oneself', () => {
  it('catches itself about to do the thing it regrets', () => {
    // Always joked when asked anything real, until it cost them somebody.
    const joker = nature({}, { portrait: { asked_feelings: 'deflect' } });
    const lost: Turn[] = [[{ asked_open: 0.8 }, 'deflect'], [{ rejected: 0.8, abandoned: 0.7 }, 'mask'], [{}, 'solve'], [{}, 'solve'], [{ asked_open: 0.8 }]];
    const whole = live(joker, lost);
    expect(whole.now!.expects!.act).toBe('deflect');
    expect(whole.now!.stage.some((s) => s.on === 'habit')).toBe(true);
    expect(times(chance(live(joker, lost, 'self'), 'deflect'), chance(whole, 'deflect'))).toBeGreaterThan(1.5);
  });
  it('notices acting out of character, and not acting in it', () => {
    const n = nature({}, { portrait: { mocked: 'mask' } });
    const lapse = (did: Response, without?: Part) => live(n, [[{ humiliated: 0.8 }, did], [{}]], without).state.inner!.lapse;
    expect(lapse('attack')).toMatchObject({ did: 'attack', expected: 'mask' });
    expect(lapse('mask')).toBeUndefined();
    expect(lapse('attack', 'self')).toBeUndefined();
  });
});

describe('the rest of the brain', () => {
  it('is heard: a goal, a mood and a bond each move what they do', () => {
    const n = nature();
    const one = (outside?: Parameters<typeof liveThrough>[4]) => {
      const m = { id: 'a', ts: 1, text: 'hm', controlledBy: 'human', speaker: { type: 'user', displayName: 'Sam' } } as ChatMessage;
      return liveThrough(n, [m], { a: { h: perceptHash('hm'), c: { asked_open: 0.8, accused: 0.4 } } }, { id: 'k', name: 'Kit' }, outside);
    };
    const open = (o?: Parameters<typeof liveThrough>[4]) => chance(one(o), 'open_up', 'reach_out');
    expect(open({ goal: { kind: 'conceal', text: 'keep it hidden', urgency: 1 } })).toBeLessThan(open() - 0.08);
    expect(open({ bond: 0.9 })).toBeGreaterThan(open({ bond: -0.9 }) + 0.15);
    expect(one({ mood: -0.9 }).now!.threat).toBeGreaterThan(one({ mood: 0.9 }).now!.threat);
  });
  it('moves nothing before anything has happened', () => {
    const l = live(nature(), [[{ raised_voice: 0.8 }]]);
    expect(l.now!.stage.filter((s) => s.on !== 'moment' && s.on !== 'memory')).toHaveLength(0);
  });
});

describe('a grievance', () => {
  const told: Turn[] = [[{ asked_open: 0.8 }, 'open_up'], [{ humiliated: 0.9, betrayed: 0.9 }, 'mask'], [{}, 'solve']];
  const quiet: Turn = [{ asked_open: 0.8 }];
  const n = nature({}, { outlook: { iMatter: 0.75 } });
  it('is held against whoever did it, not against having trusted, and gets said once it is quiet', () => {
    const l = live(n, [...told, quiet]);
    expect(l.state.inner!.concerns.map((c) => c.kind)).not.toContain('regret');
    expect(times(chance(l, 'assert', 'withdraw'), chance(live(n, [...told, [{ asked_open: 0.8 }, undefined, '', 'Ann']]), 'assert', 'withdraw'))).toBeGreaterThan(1.5);
  });
});

describe('what stays', () => {
  const quiet: Turn = [{ asked_open: 0.8 }];
  const hurt: Turn = [{ humiliated: 0.9, betrayed: 0.9 }, 'mask'];
  const long = Array.from({ length: 30 }, (): Turn => [{}, 'solve']);
  const kinds = (l: Living) => l.now!.stage.flatMap((s) => (s.on === 'concern' ? [s.concern.kind] : []));
  it('is still there a month later when the one who did it walks in', () => {
    expect(kinds(live(nature(), [hurt, ...long, [{}, 'solve', 'a month later'], quiet]))).toContain('hurt');
    expect(kinds(live(nature(), [[{ comforted: 0.9, helped: 0.8 }, 'open_up'], ...long, [{}, 'solve', 'a month later'], quiet]))).toContain('kindness');
  });
  it('is let go of when they make it right, and not before', () => {
    const sorry: Turn = [{ apology: 0.9 }, 'mask'];
    const peak = (l: Living) => l.state.inner!.concerns.find((c) => c.kind === 'hurt')?.peak ?? 0;
    expect(peak(live(nature(), [hurt, sorry, sorry, sorry, quiet]))).toBeLessThan(0.4 * peak(live(nature(), [hurt, ...long, quiet])));
  });
});

describe('time', () => {
  it('passes when the story says so, not when somebody talks about it', () => {
    expect(['"See you next week," he says.', '“Two years after the war I came home,” she says.', 'She counts on two days after the war.'].map(nightsIn)).toEqual([0, 0, 0]);
    expect(['Four days later, the kitchen is quiet.', 'Two weeks later Sam rings. "Tomorrow?"', 'The next morning it rains.'].map(nightsIn)).toEqual([4, 14, 1]);
  });
});

describe('narration', () => {
  it('is nobody to thank or resent', () => {
    const ms = [['n1', 'narrator', 'A stranger’s coat is put round them.'], ['k1', 'character', 'Thanks.'], ['n2', 'narrator', 'It rains.']]
      .map(([id, type, text], ts) => ({ id, ts, text, controlledBy: 'ai', speaker: { type, displayName: type === 'narrator' ? 'Narrator' : 'Kit', characterId: type === 'narrator' ? undefined : 'k' } })) as ChatMessage[];
    const p: Percepts = { n1: { h: perceptHash(ms[0].text), c: { comforted: 0.9, helped: 0.9 } }, k1: { h: perceptHash(ms[1].text), c: {}, d: 'open_up' }, n2: { h: perceptHash(ms[2].text), c: {} } };
    const { inner } = liveThrough(nature(), ms, p, { id: 'k', name: 'Kit' }).state;
    expect(inner!.concerns).toEqual([]);
    expect(inner!.others).toEqual({});
  });
});

describe('in words', () => {
  const week: Turn = [{}, 'solve', 'four days later'];
  const hot = () => fighter(angry);
  const mind = (l: Living, n: Nature) => ({ name: 'Kit', nature: n, state: l.state, now: l.now, who: { key: 'sam', name: 'Sam' }, said: (id: string) => `what ${id.startsWith('b') ? 'Kit' : 'Sam'} did earlier ("${id}")` });
  const say = (l: Living, n: Nature) => onMind(mind(l, n)).join('\n');
  it('can say what it resolved, and what slipped', () => {
    const n = hot();
    expect(say(live(n, [...swung, week, [insult]]), n)).toMatch(/sworn not to again/);
    expect(say(live(n, [...swung, week, [{ humiliated: 0.9, raised_voice: 0.9, struck: 0.9, cornered: 0.9 }]]), n)).toMatch(/had sworn never to hit back/);
  });
  it('stays short and never shows its workings', () => {
    const n = hot();
    for (const turns of [[...swung, [insult] as Turn], [...swung, week, [insult] as Turn], [...swung, ...swung, week, ...swung, [insult] as Turn]]) {
      const l = live(n, turns);
      expect(composeMind(mind(l, n))).not.toContain(onMind(mind(l, n))[0]);
      const text = `${composeMind(mind(l, n))}\n${say(l, n)}`;
      expect(text.length).toBeLessThan(2200);
      expect(text.replace(/\("[ab]\d+"\)/g, '')).not.toMatch(/\d|undefined|NaN|\b(?:bid|stage|threat|belief|schema|coping|arousal)s?\b/i);
    }
  });
  it('has nothing on its mind before anything has happened', () => {
    const l = live(nature(), [[{ raised_voice: 0.8 }]]);
    expect(onMind({ name: 'Kit', nature: nature(), state: l.state, now: l.now, who: { key: 'sam', name: 'Sam' } })).toEqual([]);
  });
});
