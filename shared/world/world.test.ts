import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import { ago, clockTime, describeWhen, mentionsTimeJump, skipMinutes } from './clock';
import { composeWorldContext, worldBeatInstruction } from './compose';
import {
  leadHasWaited, liveCues, nextBeat, pickMover, passDue, personIdFor, readFate, readWill, rollDice, takesAwayAChoice, walkOnAddressed,
} from './engine';
import { applyPatch, compactWorld, emptyWorldState, foldWorld, headTick, makeAnchor, MAX_TICKS, unreadMessages } from './fold';
import { fatePrompt, seedPrompt, willPrompt } from './prompts';
import type { Destiny, WorldFile, WorldPatch, WorldState, WorldTick } from './types';

let n = 0;
const msg = (text: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${++n}`, ts: n, speaker: { type: 'character', characterId: 'maya', displayName: 'Maya' }, controlledBy: 'ai', text, ...over,
});
const you = (text: string) => msg(text, { speaker: { type: 'user', displayName: 'Sam' }, controlledBy: 'human' });

function world(): WorldState {
  return {
    ...emptyWorldState(),
    clock: 7 * 1440 + 19 * 60, place: 'the Lantern', seq: 10, present: ['cast:maya'],
    people: {
      'cast:maya': { id: 'cast:maya', name: 'Maya', role: '', appearances: 1, met: true, want: 'to sell the bar', wont: 'admit she is broke', secret: 'the sale is already signed' },
      'cast:jon': { id: 'cast:jon', name: 'Jon', role: '', appearances: 1, met: true, secret: 'he forged the deed' },
      p1: { id: 'p1', name: 'Tomas Reyes', role: 'night porter', appearances: 2, met: true, want: 'his back pay' },
    },
    events: [
      { id: 'e1', at: 6 * 1440, what: 'Maya met the buyer in secret', knownBy: ['cast:maya'], weight: 2 },
      { id: 'e2', at: 6 * 1440, what: 'Jon burned the ledger', knownBy: ['cast:jon'], weight: 3 },
      { id: 'e3', at: 7 * 1440, what: 'Sam lent Maya money', knownBy: ['you', 'cast:maya'], weight: 2, byPlayer: true, onstage: true },
    ],
    threads: [{ id: 't1', title: 'The missing takings', truth: 'Tomas is covering for his son', involved: ['p1'], filled: 1, size: 4, status: 'open' }],
  };
}
const destiny: Destiny = { id: 'd1', text: 'Maya falls in love with Sam', strength: 'pull', pace: 'steady', status: 'active', createdAt: 0 };
const ctx = { ownerName: 'Sam', storyCount: 40, destinies: [destiny], castNames: ['Maya', 'Jon'] };
const file = (ticks: WorldTick[] = [], base = world()): WorldFile => ({
  version: 1, chatId: 'c', createdAt: 0, enabled: true, tempo: 'alive', seed: 7, base, ticks, destinies: [destiny],
});
function tick(messages: ChatMessage[], parent: WorldTick | null, patch: WorldPatch): WorldTick {
  return { id: `k${++n}`, parentId: parent?.id ?? null, kind: 'pass', madeAt: n, anchor: makeAnchor(messages, parent)!, patch };
}

describe('the world follows the transcript', () => {
  const m = [you('hello'), msg('hi'), you('dance?'), msg('fine')];
  const t1 = tick(m.slice(0, 2), null, { minutes: 10 });
  const t2 = tick(m, t1, { minutes: 100, place: 'the roof' });
  const f = file([t1, t2]);

  it('folds the whole chain', () => {
    const { state, head } = foldWorld(f, m);
    expect(head?.id).toBe(t2.id);
    expect(state.clock).toBe(world().clock + 110);
    expect(state.place).toBe('the roof');
  });
  it('rewinds when the newest messages are gone, and returns when they come back', () => {
    expect(foldWorld(f, m.slice(0, 2)).state.place).toBe('the Lantern');
    expect(foldWorld(f, m).state.place).toBe('the roof');
  });
  it('undoes what was made of a swiped-away reply, and restores it with the original text', () => {
    const swiped = [...m.slice(0, 3), { ...m[3], text: 'no.' }];
    expect(foldWorld(f, swiped).head?.id).toBe(t1.id);
    expect(unreadMessages(swiped, headTick(f, swiped)).map((x) => x.id)).toEqual([m[2].id, m[3].id]);
    expect(foldWorld(f, m).head?.id).toBe(t2.id);
  });
  it('keeps months of story when an old typo is fixed or an old line deleted', () => {
    expect(foldWorld(f, [{ ...m[0], text: 'hello!' }, ...m.slice(1)]).head?.id).toBe(t2.id);
    expect(foldWorld(f, m.slice(1)).head?.id).toBe(t2.id);
  });
  it('gives each fork its own world', () => {
    const other = [...m.slice(0, 2), you('goodbye'), msg('oh')];
    const t3 = tick(other, t1, { place: 'the street' });
    const both = file([t1, t2, t3]);
    expect(foldWorld(both, other).state.place).toBe('the street');
    expect(foldWorld(both, m).state.place).toBe('the roof');
  });
  it('compacts a long story without changing it', () => {
    const long: ChatMessage[] = [];
    const ticks: WorldTick[] = [];
    for (let i = 0; i < MAX_TICKS + 20; i++) {
      long.push(msg(`line ${i}`));
      ticks.push(tick(long, ticks.at(-1) ?? null, { minutes: 1 }));
    }
    const small = compactWorld(file(ticks), long);
    expect(small.ticks.length).toBeLessThan(MAX_TICKS);
    expect(foldWorld(small, long).state).toEqual(foldWorld(file(ticks), long).state);
  });
  it('moves every reference when a walk-on becomes cast', () => {
    const s = applyPatch(world(), { rename: { from: 'p1', to: 'cast:tomas' } });
    expect(s.people.p1).toBeUndefined();
    expect(s.people['cast:tomas'].want).toBe('his back pay');
    expect(s.threads[0].involved).toEqual(['cast:tomas']);
  });
});

describe('what a speaker is given', () => {
  const messages = [you('evening'), msg('evening')];
  const forMaya = composeWorldContext(world(), { personId: 'cast:maya', ownerName: 'Sam', messages, unread: [] });
  it('has their own life', () => {
    expect(forMaya).toContain('to sell the bar');
    expect(forMaya).toContain('the sale is already signed');
    expect(forMaya).toContain('met the buyer');
  });
  it('has nobody else\'s secrets, acts or truths', () => {
    expect(forMaya).not.toMatch(/ledger|forged|covering for/);
    const plain = composeWorldContext(world(), { personId: null, ownerName: 'Sam', messages, unread: [] });
    expect(plain).not.toMatch(/buyer|signed|ledger|sell the bar/);
  });
  it('shows destinies to FATE alone', () => {
    const state = world();
    const cast = [{ id: 'cast:maya', name: 'Maya', essence: 'owns a bar' }];
    const roll = { kind: 'detail' as const };
    const fate = fatePrompt({ state, ownerName: 'Sam', castNames: ['Maya'], destinies: [destiny], roll, scene: '', setting: '' });
    expect(fate.user).toContain(destiny.text);
    const will = willPrompt({ state, ownerName: 'Sam', cast, people: Object.values(state.people), scene: 'x', lead: '' });
    expect(will.user + will.system).not.toContain(state.threads[0].truth);
    // The others cannot even be handed one: neither takes a destiny, and nor does a world beat.
    for (const p of [will, seedPrompt({ owner: { name: 'Sam', description: '' }, cast, scenario: '', lore: '', summary: '', scene: '' })]) {
      expect(p.system + p.user).not.toContain('falls in love');
    }
    const beat = worldBeatInstruction(state, { speaker: state.people.p1, ownerName: 'Sam', castNames: ['Maya'], unread: [] });
    expect(beat).not.toMatch(/falls in love|covering for/);
    expect(beat).toContain('Only Tomas Reyes may speak');
  });
});

describe('will', () => {
  it('records what absent people did and ignores acts invented for people on stage', () => {
    const { patch } = readWill({
      minutes: 15, present: ['Maya'],
      people: [
        { name: 'Maya', want: 'to close early', did: { what: 'Maya left town' } },
        { name: 'Jon', did: { what: 'Jon called the buyer', seenBy: ['Tomas', 'Sam'], because: 'e2', weight: 2 } },
        { name: 'Sam', want: 'to confess' },
      ],
    }, world(), ctx);
    expect(patch.events!.map((e) => e.what)).toEqual(['Jon called the buyer']);
    expect(patch.events![0]).toMatchObject({ knownBy: ['cast:jon', 'p1'], cause: 'e2' });
    expect(patch.people!.find((p) => p.id === 'cast:maya')).toMatchObject({ want: 'to close early' });
    expect(patch.people!.some((p) => p.id === 'you')).toBe(false);
  });
  it('remembers people who turned up in the prose, once', () => {
    const { patch } = readWill({ present: ['Maya', 'Ines'], newcomers: [{ name: 'Ines', role: 'courier' }, { name: 'tomas', role: 'x' }] }, world(), ctx);
    expect(patch.people!.filter((p) => p.name)).toHaveLength(1);
    expect(patch.people!.find((p) => p.name === 'Ines')).toMatchObject({ met: true, appearances: 1 });
  });
  it('survives nonsense', () => {
    for (const raw of [null, {}, { people: 'x', happened: [null, 3], threads: [{ id: 'zz' }], minutes: 'soon' }]) {
      expect(readWill(raw, world(), ctx).patch.events).toEqual([]);
    }
  });
});

describe('fate', () => {
  it('may not write a heart or a decision', () => {
    for (const s of ['Maya falls in love with Sam', 'Maya finally realizes she cares', 'You decide to stay', 'Jon agrees to sell']) {
      expect(takesAwayAChoice(s, ['Sam', 'Maya', 'Jon'])).toBe(true);
    }
    for (const s of ['The last bus breaks down outside the bar', 'Maya\'s landlord knocks, three weeks early', 'A courier needs a signature from Jon']) {
      expect(takesAwayAChoice(s, ['Sam', 'Maya', 'Jon'])).toBe(false);
    }
    expect(readFate({ cue: { what: 'Maya forgives Sam', weight: 2 } }, world(), { kind: 'fate', targetId: 'd1' }, ctx).patch.cues).toEqual([]);
  });
  it('turns an upheaval with no cause into its own foreshadowing', () => {
    const raw = { cue: { what: 'The bar burns down', weight: 3, hint: 'The fuse box ticks', cause: null } };
    const { patch } = readFate(raw, world(), { kind: 'fate', targetId: 'd1' }, ctx);
    expect(patch.cues).toMatchObject([{ what: 'The fuse box ticks', delivery: 'ambient' }]);
    expect(patch.plants).toMatchObject([{ text: 'The bar burns down', plantedAt: 40 }]);
    const earned = readFate({ cue: { ...raw.cue, cause: 'e2' } }, world(), { kind: 'fate', targetId: 'd1' }, ctx);
    expect(earned.patch.cues).toMatchObject([{ what: 'The bar burns down', cause: 'e2', delivery: 'beat' }]);
  });
  it('invents people only when the dice asked for one', () => {
    const raw = { cue: { what: 'Someone comes in' }, newPerson: { name: 'Ada', role: 'locksmith' } };
    expect(readFate(raw, world(), { kind: 'detail' }, ctx).patch.people).toEqual([]);
    const made = readFate(raw, world(), { kind: 'stranger' }, ctx).patch;
    expect(made.people).toMatchObject([{ name: 'Ada' }]);
    expect(made.cues![0].personId).toBe(made.people![0].id);
  });
  it('moves a destiny one step, on evidence, at its pace, and never by announcement', () => {
    const roll = { kind: 'fate' as const, targetId: 'd1' };
    const say = (stage: number, evidence: string) => ({ fates: [{ id: 'd1', stage, evidence }] });
    // It only notes that something was tried.
    const still = { d1: { stage: 0, triedAt: 40 } };
    expect(readFate(say(4, 'nothing'), world(), roll, ctx).patch.fates).toMatchObject(still);
    expect(readFate(say(4, 'e1'), world(), roll, ctx).patch.fates).toMatchObject(still);
    const moved = readFate(say(4, 'e3'), world(), roll, ctx).patch.fates!;
    expect(moved.d1.stage).toBe(1);
    expect(readFate(say(2, 'e3'), { ...world(), fates: moved }, roll, { ...ctx, storyCount: 90 }).patch.fates!.d1.stage).toBe(1);
    const refused = readFate({ fates: [{ id: 'd1', resisted: 'she left early' }] }, world(), roll, ctx).patch.fates!;
    expect(refused.d1).toMatchObject({ stage: 0, resisted: ['she left early'] });
  });
  it('takes a line of the story as proof, but only one that is really there', () => {
    const roll = { kind: 'detail' as const };
    const scene = 'Maya: *Something in my chest goes "warm" and stupid.* "Drink up."';
    const say = (evidence: string) => readFate({ fates: [{ id: 'd1', stage: 2, evidence }] }, world(), roll, { ...ctx, scene }).patch.fates;
    expect(say('something in my chest goes warm and stupid')!.d1.stage).toBe(1);
    expect(say('she loves him with all her heart')).toBeUndefined();
    expect(say('Maya')).toBeUndefined();
  });
});

describe('dice', () => {
  const roll = (over: Partial<Parameters<typeof rollDice>[0]> = {}, i = 0) =>
    rollDice({ state: world(), seed: 7, anchorId: `a${i}`, tempo: 'alive', storyCount: 60, destinies: [{ ...destiny, strength: 'drift' }], ...over });
  const share = (over: Partial<Parameters<typeof rollDice>[0]> = {}) => {
    let hits = 0;
    for (let i = 0; i < 1000; i++) if (roll(over, i).kind !== 'quiet') hits++;
    return hits / 1000;
  };
  const pulse = (over: object) => ({ ...world(), pulse: { ...world().pulse, rest: 0, ...over } });

  it('is reproducible', () => expect(roll({ state: pulse({}) }, 3)).toEqual(roll({ state: pulse({}) }, 3)));
  it('leaves most moments alone, and grows restless after a lull', () => {
    const fresh = share({ state: pulse({}) });
    const stale = share({ state: pulse({ lull: 3 }) });
    expect(fresh).toBeGreaterThan(0.24); expect(fresh).toBeLessThan(0.36);
    expect(stale).toBeGreaterThan(0.68);
    expect(share({ state: pulse({}), tempo: 'calm' })).toBeLessThan(fresh);
  });
  it('opens a new scene on something more than scenery', () => {
    const kinds = new Set(Array.from({ length: 300 }, (_, i) => roll({ state: pulse({}), force: true }, i).kind));
    expect(kinds.has('quiet') || kinds.has('detail')).toBe(false);
  });
  it('never breaks into a moment or a rest', () => {
    expect(share({ state: pulse({ open: false, lull: 9 }) })).toBe(0);
    // But a scene that never stops being tense may not silence the world for good.
    expect(share({ state: pulse({ open: false, lull: 9, shut: 2 }) })).toBeGreaterThan(0.8);
    expect(share({ state: pulse({ rest: 1, lull: 9 }) })).toBe(0);
  });
  it('gives an overdue destiny its turn whatever the dice say, but not twice running and not mid-moment', () => {
    const bound: Destiny = { ...destiny, strength: 'bound', pace: 'soon' };
    const at = (storyCount: number, triedAt: number, over = {}) => share({ destinies: [bound], storyCount, state: { ...pulse(over), fates: { d1: { stage: 0 as const, movedAt: 0, triedAt, resisted: [] } } } });
    expect(at(60, 55)).toBe(1);
    expect(roll({ destinies: [bound], state: pulse({}) }).kind).toBe('fate');
    expect(at(60, 59)).toBeLessThan(0.5);
    expect(at(60, 0, { open: false })).toBe(0);
    expect(at(60, 0, { rest: 1 })).toBe(0);
  });
  it('lets go of a destiny that keeps being refused, unless it is bound', () => {
    const state = { ...pulse({ lull: 9 }), fates: { d1: { stage: 0 as const, movedAt: 0, resisted: ['a', 'b', 'c'] } } };
    const kinds = (d: Destiny) => new Set(Array.from({ length: 400 }, (_, i) => roll({ state, storyCount: 400, destinies: [d] }, i).kind));
    expect(kinds(destiny).has('fate')).toBe(false);
    expect(kinds({ ...destiny, strength: 'bound' }).has('fate')).toBe(true);
    expect(kinds(destiny).size).toBeGreaterThan(4);
  });
});

describe('delivery', () => {
  const cue = { id: 'c1', kind: 'incident' as const, what: 'x', weight: 2 as const, delivery: 'beat' as const, madeAt: 2 };
  const state = (): WorldState => ({ ...world(), cues: [cue], pulse: { ...world().pulse, open: true } });
  it('spends a cue exactly while a message delivered it', () => {
    const m = [you('a'), msg('b')];
    expect(nextBeat(state(), m, 'alive')?.id).toBe('c1');
    const beat = msg('It happens.', { extra: { world: { cueId: 'c1' } } });
    expect(liveCues(state(), [...m, beat], 'beat')).toEqual([]);
    expect(nextBeat(state(), m, 'alive')?.id).toBe('c1');
  });
  it('waits for a closed moment and keeps beats apart', () => {
    const m = [you('a'), msg('b')];
    expect(nextBeat({ ...state(), pulse: { ...state().pulse, open: false } }, m, 'alive')).toBeNull();
    expect(nextBeat(state(), [msg('Earlier.', { extra: { world: { cueId: 'c0' } } }), ...m], 'alive')).toBeNull();
  });
  it('knows when the player is talking to a walk-on', () => {
    const s = { ...world(), present: ['cast:maya', 'p1'] };
    const names = ['Maya', 'Jon'];
    const ask = (t: string, before?: ChatMessage) => { const m = [before ?? msg('Hm.'), you(t)]; return walkOnAddressed(s, m, [], names); };
    expect(ask('Tomas, sit down')).toBe('p1');
    expect(ask('What does the porter want?')).toBe('p1');
    expect(ask('Maya, who is he?')).toBeNull();
    expect(ask('And who are you?')).toBeNull();
    expect(ask('And who are you?', msg('A man coughs.', { extra: { world: { personId: 'p1' } } }))).toBe('p1');
    expect(walkOnAddressed({ ...s, present: ['cast:maya'] }, [you('Tomas!')], [], names)).toBeNull();
  });
  it('does not hand a walk-on the lines meant for somebody else', () => {
    const ask = (name: string, role: string, t: string) => walkOnAddressed({
      ...world(), present: ['p1'], people: { p1: { id: 'p1', name, role, appearances: 1 } },
    }, [msg('Hm.'), you(t)], [], ['Maya', 'Майя']);
    expect(ask('The bartender', 'bartender', 'Maya, look at the door.')).toBeNull();
    expect(ask('The bartender', 'bartender', 'Look at the door.')).toBeNull();
    expect(ask('The bartender', '', 'Bartender, two more.')).toBe('p1');
    expect(ask('Will Hart', 'lawyer', 'I will stay.')).toBeNull();
    expect(ask('Will Hart', 'lawyer', 'Will, stay.')).toBe('p1');
    expect(ask('Ann Lee', 'owns the coffee shop', 'Want some coffee?')).toBeNull();
    expect(ask('Нора', '', 'Нора, кто ты?')).toBe('p1');
    expect(ask('Нора', '', 'Майя, пойдём')).toBeNull();
    expect(ask('Maya', 'now has a card', 'Hello, Maya')).toBeNull();
  });
  it('gives the lead their turn back when a walk-on keeps the player talking', () => {
    const beat = () => msg('"Well?"', { speaker: { type: 'narrator', displayName: 'Narrator' }, extra: { world: { personId: 'p1' } } });
    expect(leadHasWaited([you('a'), msg('Maya speaks.'), beat(), you('Tomas?')])).toBe(false);
    expect(leadHasWaited([you('a'), msg('b'), you('Tomas?'), beat(), you('Tomas!')])).toBe(true);
  });
  it('makes somebody elsewhere act, never somebody on stage', () => {
    const s = world(); let r = 0;
    const picks = Array.from({ length: 200 }, () => pickMover(Object.values(s.people), s, 'alive', () => (r = (r + 0.37) % 1)));
    expect(picks.filter(Boolean).length).toBeGreaterThan(80);
    expect(picks.some((p) => p?.id === 'cast:maya')).toBe(false);
  });
  it('runs on a cadence, or at once when time jumps', () => {
    const m = (k: number) => Array.from({ length: k }, () => msg('x'));
    expect(passDue('alive', m(2), false)).toBe(false);
    expect(passDue('alive', m(4), false)).toBe(true);
    expect(passDue('calm', m(2), true)).toBe(true);
    expect(passDue('alive', [], true)).toBe(false);
  });
});

describe('history that changes underneath the world', () => {
  const m = [you('night'), msg('night')];
  const skip = (): WorldTick => ({ ...tick(m, null, { minutes: 9000, cues: [{ id: 'c20', kind: 'opening', what: 'x', weight: 2, delivery: 'beat', madeAt: 2 }], seq: 20 }), kind: 'skip' });
  it('takes back a time skip with the scene it opened', () => {
    const f = file([skip()]);
    const opening = msg('Morning.', { extra: { world: { cueId: 'c20' } } });
    expect(foldWorld(f, m).state.clock).toBe(world().clock + 9000);
    expect(foldWorld(f, [...m, opening, you('hi')]).state.clock).toBe(world().clock + 9000);
    expect(foldWorld(f, [...m, you('wait, one more thing')]).state.clock).toBe(world().clock);
  });
  it('never hands out an id twice', () => {
    const f = file([skip()]);
    expect(foldWorld(f, [m[0]]).state.seq).toBe(20);
    expect(foldWorld(file(), [msg('x', { extra: { world: { cueId: 'c31', personId: 'p8' } } })]).state.seq).toBe(31);
  });
  it('keeps moving when most of the story is hidden', () => {
    const s = foldWorld(file([], { ...world(), fates: { d1: { stage: 1, movedAt: 90, resisted: [] } } }), m).state;
    expect(s.fates.d1.movedAt).toBe(2);
  });
  it('does not revive somebody removed while a pass was thinking', () => {
    const s = applyPatch(applyPatch(world(), { removePeople: ['p1'] }), { people: [{ id: 'p1', want: 'x' }], present: ['p1'] });
    expect(s.people.p1).toBeUndefined();
    expect(s.present).toEqual([]);
  });
  it('gives a deed one consequence', () => {
    const base = world();
    const { patch } = readFate({ cue: { what: 'The bank rings Maya about a deposit.', cause: 'e3', weight: 2 } }, base, { kind: 'consequence', targetId: 'e3' }, ctx);
    const s = { ...applyPatch(base, patch), cues: [] };
    expect(Array.from({ length: 300 }, (_, i) => rollDice({ state: { ...s, pulse: { ...s.pulse, open: true, rest: 0, lull: 9 } }, seed: i, anchorId: `a${i}`, tempo: 'stormy', storyCount: 40, destinies: [] })).some((r) => r.kind === 'consequence')).toBe(false);
  });
});

describe('names and time', () => {
  it('resolves only what is certain', () => {
    const names = { ownerName: 'Sam Hale', people: { ...world().people, p2: { id: 'p2', name: 'Tomas Quill', role: '', appearances: 0 } } };
    expect(personIdFor('maya', names)).toBe('cast:maya');
    expect(personIdFor('Tomas', names)).toBeNull();
    expect(personIdFor('Sam', names)).toBe('you');
    expect(personIdFor(42, names)).toBeNull();
    const two = { ownerName: 'Sam Hale', people: { a: { id: 'a', name: 'Mr. Kim', role: '', appearances: 0 }, b: { id: 'b', name: 'The bartender', role: '', appearances: 0 } } };
    expect(personIdFor('Mr. Park', two)).toBeNull();
    expect(personIdFor('The Doctor', two)).toBeNull();
    expect(personIdFor('Sam Stone', two)).toBeNull();
    expect(personIdFor('Bartender', two)).toBe('b');
  });
  it('tells story time', () => {
    const c = 2 * 1440 + 19 * 60 + 5;
    expect(describeWhen(c)).toBe('Day 3, evening');
    expect(clockTime(c)).toBe('19:05');
    expect(ago(c - 1440, c)).toBe('yesterday');
    expect(ago(c - 9 * 1440, c)).toBe('9 days ago');
    expect(ago(c - 1100 * 1440, c)).toBe('3 years ago');
    expect(clockTime(c + skipMinutes(c, 'tomorrow'))).toBe('08:30');
    expect(clockTime(c + skipMinutes(c, 'days'))).toBe('10:00');
    expect(mentionsTimeJump('The next morning she is gone.')).toBe(true);
    expect(mentionsTimeJump('See you tomorrow.')).toBe(false);
  });
});
