/**
 * The parts of the world that must not be left to a language model: when things
 * happen, how often, whether a claim is allowed, and who gets to answer.
 *
 * Models are poor at randomness and restraint. Asked "should something happen?"
 * they say yes every time, and asked to surprise they reach for the same storm
 * and the same stranger. So the dice are code, seeded and testable, and the
 * model only fills in what the dice already decided.
 */
import type { ChatMessage } from '../types';
import { hashText, readable } from './fold';
import {
  PLAYER_ID, type CueKind, type Destiny, type FateProgress, type FateStage, type RollKind, type WorldCue,
  type WorldEvent, type WorldPatch, type WorldPerson, type WorldPulse, type WorldState, type WorldTempo, type WorldThread,
} from './types';

// ---------- dice ----------

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const diceFor = (seed: number, anchorId: string, salt = '') => rng(seed ^ parseInt(hashText(anchorId + salt), 36));

interface Tempo {
  /** Story messages between passes. */
  every: number;
  /** Chance something happens on a pass, and how much each quiet one adds. */
  base: number;
  rise: number;
  /** Story messages that must pass between two world beats. */
  beatGap: number;
  /** Story messages between brand-new people. */
  strangerGap: number;
}

export const TEMPO: Record<WorldTempo, Tempo> = {
  calm: { every: 6, base: 0.15, rise: 0.1, beatGap: 10, strangerGap: 50 },
  alive: { every: 4, base: 0.3, rise: 0.15, beatGap: 6, strangerGap: 28 },
  stormy: { every: 4, base: 0.55, rise: 0.2, beatGap: 4, strangerGap: 16 },
};

/** Fewest story messages between two steps of a destiny. */
export const PACE_GAP: Record<Destiny['pace'], number> = { slow: 24, steady: 12, soon: 5 };
/** How many gaps may pass before the world stops leaving it to chance. A drift is always left to chance. */
const OVERDUE: Record<Destiny['strength'], number> = { drift: Infinity, pull: 1.5, bound: 1 };
const LEAN: Record<Destiny['strength'], number> = { drift: 1.5, pull: 3, bound: 5 };
/** Refusals after which only a `bound` destiny keeps trying. */
export const RESIST_LIMIT = 3;
/** A plant needs time to be half forgotten before it pays off. */
export const PLANT_RIPE = 8;
const MAX_OPEN_THREADS = 3;
/** Passes a moment may hold the world off. A scene that stays tense for an hour is not one moment. */
export const SHUT_LIMIT = 2;
/** How often somebody away from the scene must act, rather than may. */
const MOVER_CHANCE: Record<WorldTempo, number> = { calm: 0.35, alive: 0.6, stormy: 0.8 };

export const interruptible = (pulse: WorldPulse) => pulse.open || (pulse.shut ?? 0) >= SHUT_LIMIT;

/** Left to itself a model lets everybody offstage sit still, so the dice name somebody. */
export function pickMover(people: WorldPerson[], state: WorldState, tempo: WorldTempo, next: () => number): WorldPerson | undefined {
  const away = people.filter((p) => !state.present.includes(p.id));
  return next() < MOVER_CHANCE[tempo] ? away[Math.floor(next() * away.length)] : undefined;
}

export interface Roll {
  kind: RollKind;
  /** The event, person, thread, plant or destiny it landed on. */
  targetId?: string;
}

export const activeDestinies = (destinies: Destiny[], state: WorldState) =>
  destinies.filter((d) => d.status === 'active' && (state.fates[d.id]?.stage ?? 0) < 4);

/** Things the player did that mattered and that nothing has come of yet. */
export function unansweredDeeds(state: WorldState): WorldEvent[] {
  const answered = new Set(state.events.map((e) => e.cause));
  return state.events.filter((e) => e.byPlayer && e.weight >= 2 && !e.answered && !answered.has(e.id));
}

export function rollDice(input: {
  state: WorldState; seed: number; anchorId: string; tempo: WorldTempo; storyCount: number; destinies: Destiny[];
  /** A time skip always gives the world something to open on. */
  force?: boolean;
}): Roll {
  const { state, storyCount } = input;
  const tempo = TEMPO[input.tempo];
  const next = diceFor(input.seed, input.anchorId, input.force ? 'skip' : '');
  const { pulse } = state;
  if (!input.force) {
    // Never break into a moment that is still being played, and let a big one breathe.
    if (!interruptible(pulse) || pulse.rest > 0) return { kind: 'quiet' };
  }
  const willing = activeDestinies(input.destinies, state).map((d) => {
    const p = state.fates[d.id];
    // Pushed back? Give it room before trying another way.
    const wait = Math.min(PACE_GAP[d.pace] * (0.5 + 0.5 * (p?.resisted.length ?? 0)), PACE_GAP[d.pace] * 2);
    const since = storyCount - Math.max(p?.movedAt ?? 0, p?.triedAt ?? 0);
    return { d, since, wait, over: since / Math.max(wait, PACE_GAP[d.pace] * OVERDUE[d.strength]), given: d.strength !== 'bound' && (p?.resisted.length ?? 0) >= RESIST_LIMIT };
  }).filter((x) => !x.given && x.since >= x.wait);
  // Asked for and long unserved: this is a promise to the player, not a matter of luck.
  const owed = willing.filter((x) => x.over >= 1).sort((a, b) => b.over - a.over)[0];
  if (owed) return { kind: 'fate', targetId: owed.d.id };
  if (!input.force) {
    if (next() >= Math.min(0.92, tempo.base + pulse.lull * tempo.rise)) return { kind: 'quiet' };
  }

  const options: { roll: Roll; weight: number }[] = [{ roll: { kind: 'detail' }, weight: 2 }];
  const add = (kind: RollKind, ids: string[], weight: number) => {
    if (ids.length) options.push({ roll: { kind, targetId: ids[Math.floor(next() * ids.length)] }, weight });
  };
  add('consequence', unansweredDeeds(state).map((e) => e.id), 3.5);
  add('return', Object.values(state.people).filter((p) => p.met && !state.present.includes(p.id)).map((p) => p.id), 3);
  add('thread', state.threads.filter((t) => t.status === 'open').map((t) => t.id), 3);
  add('payoff', state.plants.filter((p) => !p.paid && storyCount - p.plantedAt >= PLANT_RIPE).map((p) => p.id), 4);
  if (storyCount - (pulse.lastStrangerAt ?? -Infinity) >= tempo.strangerGap) {
    // The better populated the world, the less it needs somebody new.
    options.push({ roll: { kind: 'stranger' }, weight: Object.keys(state.people).length > 12 ? 0.4 : 1.5 });
  }
  for (const { d } of willing) options.push({ roll: { kind: 'fate', targetId: d.id }, weight: LEAN[d.strength] });
  // A new scene has to open on something, not on scenery.
  if (input.force && options.length > 1) options.shift();
  for (const o of options) if (o.roll.kind === pulse.lastRoll) o.weight *= 0.4;

  let r = next() * options.reduce((n, o) => n + o.weight, 0);
  return (options.find((o) => (r -= o.weight) < 0) ?? options[0]).roll;
}

export function nextPulse(prev: WorldPulse, roll: Roll, seen: { tension?: number; open?: boolean }, weight: number): WorldPulse {
  const quiet = roll.kind === 'quiet';
  return {
    ...prev,
    tension: seen.tension ?? prev.tension,
    open: seen.open ?? prev.open,
    shut: seen.open ?? prev.open ? 0 : (prev.shut ?? 0) + 1,
    lull: quiet ? prev.lull + 1 : 0,
    rest: weight >= 3 ? 2 : Math.max(0, prev.rest - 1),
    lastRoll: quiet ? prev.lastRoll : roll.kind,
  };
}

// ---------- names ----------

export interface WorldNames { ownerName: string; people: Record<string, WorldPerson> }

const norm = (s: string) => s.trim().toLowerCase().replace(/^the\s+/, '');
/** First words that do not identify anybody. */
const NOT_A_NAME = new Set(['the', 'a', 'an', 'old', 'young', 'mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'doctor', 'sir', 'lady', 'lord', 'captain', 'officer', 'professor', 'father', 'mother', 'sister', 'brother', 'aunt', 'uncle', 'person', 'man', 'woman']);
const wordsOf = (s: string) => norm(s).split(/\s+/).map((w) => w.replace(/\.$/, ''));

/** Resolve a name a model wrote to a person, or null rather than guess. */
export function personIdFor(raw: unknown, names: WorldNames): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = norm(raw);
  if (n === PLAYER_ID || n === 'the player' || n === norm(names.ownerName)) return PLAYER_ID;
  const all = Object.values(names.people);
  const exact = all.find((p) => p.id === raw.trim() || norm(p.name) === n);
  if (exact) return exact.id;
  // "Declan" is Declan Rourke, but Mr. Park is not Mr. Kim and Will Stone is not Will Hart.
  const said = wordsOf(raw);
  if (NOT_A_NAME.has(said[0])) return null;
  const same = (name: string) => { const w = wordsOf(name); return w[0] === said[0] && (w.length === 1 || said.length === 1); };
  const partial = all.filter((p) => same(p.name));
  if (partial.length === 1) return partial[0].id;
  return !partial.length && same(names.ownerName) ? PLAYER_ID : null;
}

const idsFor = (raw: unknown, names: WorldNames): string[] =>
  Array.isArray(raw) ? [...new Set(raw.map((n) => personIdFor(n, names)).filter((x): x is string => !!x))] : [];

const text = (v: unknown, cap = 280) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, cap) : '');
const weightOf = (v: unknown): 1 | 2 | 3 => (Number(v) >= 3 ? 3 : Number(v) >= 2 ? 2 : 1);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

// ---------- WILL: what people did, and what the scene did ----------

export interface PassContext {
  ownerName: string;
  storyCount: number;
  destinies: Destiny[];
  /** The story text FATE was shown, to check a quoted line against. */
  scene?: string;
  /** Set by a time skip; otherwise the scene decides how long it took. */
  minutes?: number;
}

export function readWill(raw: any, state: WorldState, ctx: PassContext): { patch: WorldPatch; pulse: { tension?: number; open?: boolean } } {
  let seq = state.seq;
  const minutes = ctx.minutes ?? Math.max(0, Math.min(30 * 24 * 60, Math.round(Number(raw?.minutes) || 0)));
  const now = state.clock + minutes;
  const people = new Map<string, Partial<WorldPerson> & { id: string }>();
  const known = { ...state.people };

  for (const n of list(raw?.newcomers).slice(0, 3)) {
    const name = text(n.name, 60);
    if (!name || personIdFor(name, { ownerName: ctx.ownerName, people: known })) continue;
    const person: WorldPerson = {
      id: `p${++seq}`, name, role: text(n.role, 120), look: text(n.look, 200) || undefined, voice: text(n.voice, 160) || undefined, appearances: 0,
    };
    known[person.id] = person;
    people.set(person.id, person);
  }
  const names: WorldNames = { ownerName: ctx.ownerName, people: known };

  const present = Array.isArray(raw?.present) ? idsFor(raw.present, names).filter((id) => id !== PLAYER_ID) : state.present;
  for (const id of present) {
    const had = known[id];
    people.set(id, {
      ...people.get(id), id, met: true, lastSeen: now,
      appearances: had.appearances + (state.present.includes(id) ? 0 : 1),
    });
  }

  const events: WorldEvent[] = [];
  const ids = () => new Set([...state.events, ...events].map((e) => e.id));
  for (const p of list(raw?.people)) {
    const id = personIdFor(p.name, names);
    if (!id || id === PLAYER_ID) continue;
    const change: Partial<WorldPerson> & { id: string } = { ...people.get(id), id };
    for (const key of ['want', 'because', 'wont', 'doing', 'where', 'secret'] as const) {
      const v = text(p[key]);
      if (v) change[key] = v;
    }
    people.set(id, change);
    // What somebody does in front of the player is written in the scene, never here.
    const what = text(p.did?.what);
    if (what && !present.includes(id)) {
      events.push({
        id: `e${++seq}`, at: Math.max(state.clock, now - 1), what, where: text(p.did.where, 80) || undefined,
        knownBy: [...new Set([id, ...idsFor(p.did.seenBy, names).filter((x) => x !== PLAYER_ID)])],
        weight: weightOf(p.did.weight), cause: ids().has(p.did.because) ? p.did.because : undefined,
      });
    }
  }
  for (const h of list(raw?.happened).slice(0, 4)) {
    const what = text(h.what);
    if (!what) continue;
    events.push({
      id: `e${++seq}`, at: now, what, onstage: true, weight: weightOf(h.weight),
      knownBy: [...new Set([PLAYER_ID, ...present, ...idsFor(h.who, names)])],
      byPlayer: personIdFor(h.by, names) === PLAYER_ID || undefined,
    });
  }

  const learned = list(raw?.learned).flatMap((l) => {
    const who = personIdFor(l.who, names);
    return who && state.events.some((e) => e.id === l.event) ? [{ eventId: String(l.event), who: [who] }] : [];
  });
  const threads: WorldPatch['threads'] = [];
  for (const t of list(raw?.threads)) {
    const had = state.threads.find((x) => x.id === t.id);
    if (!had || had.status === 'closed') continue;
    const step = t.moved === 'closer' ? 1 : t.moved === 'back' ? -1 : 0;
    threads.push({
      id: had.id, filled: Math.max(0, Math.min(had.size, had.filled + step)), note: text(t.note) || had.note,
      status: t.resolved === true ? 'closed' : had.status,
    });
  }

  const tension = Number(raw?.tension);
  return {
    patch: { minutes, place: text(raw?.place, 100) || undefined, present, people: [...people.values()], events, learned, threads, seq },
    pulse: {
      tension: Number.isFinite(tension) ? Math.max(0, Math.min(10, tension)) : undefined,
      open: typeof raw?.open === 'boolean' ? raw.open : undefined,
    },
  };
}

// ---------- FATE: circumstance only ----------

const CHOICE = '(?:decides?|decided|realiz\\w+|realis\\w+|falls? (?:in love|for)|fell (?:in love|for)|fallen (?:in love|for)|falling (?:in love|for)|agrees?|agreed|forgiv\\w+|forgave|confess\\w*|chooses?|chose|admits?|admitted|kiss\\w*|feels?|felt|loves?|wants?|accepts?|accepted|gives? in|gave in|trusts?|starts? to (?:love|trust|like))';

/** True when a "circumstance" is really somebody's heart or decision, which is not fate's to write. */
export function takesAwayAChoice(what: string, protectedNames: string[]): boolean {
  const who = ['you', ...protectedNames.flatMap((n) => [n, n.split(/\s+/)[0]])]
    .map((n) => n.trim()).filter((n) => n.length > 1)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${who.join('|')})(?![\\p{L}\\p{N}])(?:\\s+(?:and\\s+[\\p{L}]+|[\\p{L}]+ly|then|both|will|now|must|has|have|had|to|just|is|are))*\\s+${CHOICE}(?![\\p{L}])`, 'iu').test(what);
}

export const STAGES = ['not begun', 'first signs', 'taking hold', 'being tested', 'come to pass'] as const;

export function readFate(raw: any, state: WorldState, roll: Roll, ctx: PassContext & { castNames: string[] }): { patch: WorldPatch; weight: number } {
  let seq = state.seq;
  const patch: WorldPatch = { people: [], events: [], threads: [], plants: [], cues: [] };
  const names: WorldNames = { ownerName: ctx.ownerName, people: { ...state.people } };
  let strangerId: string | undefined;

  // New people only when the dice asked for one: otherwise use who is already here.
  if (roll.kind === 'stranger' && raw?.newPerson) {
    const name = text(raw.newPerson.name, 60);
    if (name && !personIdFor(name, names)) {
      const person: WorldPerson = {
        id: `p${++seq}`, name, role: text(raw.newPerson.role, 120), look: text(raw.newPerson.look, 200) || undefined,
        voice: text(raw.newPerson.voice, 160) || undefined, want: text(raw.newPerson.want) || undefined,
        secret: text(raw.newPerson.secret) || undefined, appearances: 0,
      };
      names.people[person.id] = person;
      patch.people!.push(person);
      strangerId = person.id;
    }
  }

  const causes = new Set([...state.events.map((e) => e.id), ...state.threads.map((t) => t.id), ...state.plants.map((p) => p.id)]);
  const fateId = roll.kind === 'fate' ? roll.targetId : undefined;
  let landed = 0;
  const what = text(raw?.cue?.what, 400);
  if (what && !takesAwayAChoice(what, [ctx.ownerName, ...ctx.castNames])) {
    const rolledCause = ['consequence', 'thread', 'payoff'].includes(roll.kind) ? roll.targetId : undefined;
    const cause = causes.has(raw.cue.cause) ? String(raw.cue.cause) : rolledCause;
    const weight = weightOf(raw.cue.weight);
    const hint = text(raw.cue.hint);
    if (weight === 3 && !cause && hint) {
      /**
       * Nothing big without a cause. An unearned upheaval is turned into its own
       * foreshadowing: the reader gets the small sign now, and the event itself
       * waits as a plant until it can arrive as something that was always coming.
       */
      patch.plants!.push({ id: `s${++seq}`, text: what, plantedAt: ctx.storyCount, fateId });
      patch.cues!.push({ id: `c${++seq}`, kind: 'detail', what: hint, weight: 1, delivery: 'ambient', madeAt: ctx.storyCount });
      landed = 1;
    } else {
      const personId = personIdFor(raw.cue.person, names) ?? strangerId;
      const kind: CueKind = ctx.minutes !== undefined ? 'opening'
        : roll.kind === 'detail' ? 'detail'
          : roll.kind === 'stranger' || roll.kind === 'return' ? 'arrival'
            : roll.kind === 'consequence' ? 'consequence' : raw.cue.kind === 'news' ? 'news' : 'incident';
      patch.cues!.push({
        id: `c${++seq}`, kind, what, weight, cause, madeAt: ctx.storyCount,
        // News of somebody does not bring them through the door.
        personId: personId && personId !== PLAYER_ID && kind !== 'news' ? personId : undefined,
        delivery: kind === 'opening' || (kind !== 'detail' && raw.cue.delivery !== 'ambient') ? 'beat' : 'ambient',
      });
      landed = weight;
      if (cause) patch.answered = [cause];
      if (roll.kind === 'payoff' && roll.targetId) patch.plants!.push({ id: roll.targetId, paid: true });
    }
  }

  const plant = text(raw?.plant?.text);
  if (plant) patch.plants!.push({ id: `s${++seq}`, text: plant, plantedAt: ctx.storyCount, fateId });

  if (roll.kind === 'thread' && roll.targetId) {
    const t = state.threads.find((x) => x.id === roll.targetId);
    if (t) {
      const filled = Math.min(t.size, t.filled + 1);
      patch.threads!.push({ id: t.id, filled, note: text(raw?.threadNote) || t.note, status: filled >= t.size && landed ? 'landed' : t.status });
    }
  }
  const born = raw?.newThread;
  if (text(born?.title) && text(born?.truth) && state.threads.filter((t) => t.status === 'open').length < MAX_OPEN_THREADS) {
    patch.threads!.push({
      id: `t${++seq}`, title: text(born.title, 90), truth: text(born.truth, 400), involved: idsFor(born.involved, names),
      filled: 0, size: [4, 6, 8].includes(Number(born.size)) ? Number(born.size) : 6, status: 'open',
    });
  }

  const fates: Record<string, FateProgress> = {};
  for (const f of list(raw?.fates)) {
    const d = ctx.destinies.find((x) => x.id === f.id && x.status === 'active');
    if (!d) continue;
    const had = state.fates[d.id] ?? { stage: 0 as FateStage, movedAt: 0, resisted: [] };
    const refused = text(f.resisted, 160);
    /**
     * The stage follows the story, it is not announced. One step at a time, no
     * faster than the pace allows, and only on the strength of an event that is
     * really on record, or a line really in the scene, not already spent on the previous step.
     */
    const shown = text(f.evidence, 200);
    const onRecord = shown !== had.evidence && (state.events.some((e) => e.id === shown && e.onstage) || (plain(shown).length >= 12 && plain(ctx.scene ?? '').includes(plain(shown))));
    const paced = !had.stage || ctx.storyCount - had.movedAt >= PACE_GAP[d.pace];
    if (Number(f.stage) > had.stage && had.stage < 4 && onRecord && paced) {
      fates[d.id] = { ...had, stage: (had.stage + 1) as FateStage, movedAt: ctx.storyCount, evidence: shown };
    } else if (refused && !had.resisted.includes(refused)) {
      fates[d.id] = { ...had, movedAt: ctx.storyCount, resisted: [...had.resisted, refused].slice(-6) };
    }
  }
  if (roll.kind === 'fate' && roll.targetId && ctx.destinies.some((d) => d.id === roll.targetId)) {
    const now = fates[roll.targetId] ?? state.fates[roll.targetId] ?? { stage: 0 as FateStage, movedAt: 0, resisted: [] };
    fates[roll.targetId] = { ...now, triedAt: ctx.storyCount };
  }
  if (Object.keys(fates).length) patch.fates = fates;
  patch.seq = seq;
  return { patch, weight: landed };
}

/** Letters and digits only, so quotation marks and asterisks do not decide whether a line was really said. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ---------- delivery ----------

const CUE_TTL = { beat: 16, ambient: 6 };

const marks = (messages: ChatMessage[]) => messages.flatMap((m) => (m.extra?.world ? [m.extra.world] : []));

/** Cues still waiting. Spent means a message in *this* transcript delivered it, so deleting that message gives it back. */
export function liveCues(state: WorldState, messages: ChatMessage[], delivery: WorldCue['delivery']): WorldCue[] {
  const count = readable(messages).length;
  const spent = new Set(marks(messages).map((m) => m.cueId));
  return state.cues.filter((c) => c.delivery === delivery && !spent.has(c.id)
    && (c.kind === 'opening' ? count - c.madeAt <= 1 : count - c.madeAt <= CUE_TTL[delivery]));
}

/** The beat that should play now, if the scene can take one. */
export function nextBeat(state: WorldState, messages: ChatMessage[], tempo: WorldTempo): WorldCue | null {
  const waiting = liveCues(state, messages, 'beat');
  const opening = waiting.filter((c) => c.kind === 'opening').at(-1);
  if (opening) return opening;
  const visible = readable(messages);
  let since = 0;
  for (let i = visible.length - 1; i >= 0 && !visible[i].extra?.world?.cueId; i--) since++;
  const played = since < visible.length;
  if (played && since < TEMPO[tempo].beatGap) return null;
  return interruptible(state.pulse) ? waiting.sort((a, b) => b.weight - a.weight || a.madeAt - b.madeAt)[0] ?? null : null;
}

/** Who is in the scene this minute, including anyone a beat has brought in since the last pass. */
export function presentNow(state: WorldState, unread: ChatMessage[]): string[] {
  return [...new Set([...state.present, ...marks(unread).map((m) => m.personId!).filter((id) => id && state.people[id])])];
}


/**
 * Does the player's last line belong to a walk-on rather than the cast?
 * Without this, a stranger walks in, the player says "who are you?", and the
 * lead answers for them.
 */
export function walkOnAddressed(state: WorldState, messages: ChatMessage[], unread: ChatMessage[], castNames: string[]): string | null {
  const visible = readable(messages);
  const last = visible.at(-1);
  if (!last || last.controlledBy !== 'human') return null;
  const cast = new Set(castNames.map(norm));
  const here = presentNow(state, unread).map((id) => state.people[id]).filter((p) => p && !p.id.startsWith('cast:') && !cast.has(norm(p.name)));
  if (!here.length) return null;
  const has = (w: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, flags).test(last.text);
  // A first name counts only as it is written, capital and all: "I will stay" is not said to Will.
  const called = (name: string) => {
    const bare = name.trim().replace(/^the\s+/i, '');
    if (has(bare, 'iu') && (/\s/.test(bare) || bare !== name.trim())) return true;
    const first = bare.split(/\s+/)[0];
    return !NOT_A_NAME.has(first.toLowerCase().replace(/\.$/, '')) && has(first, 'u');
  };
  // The cast come first: they are who the player is really here with.
  if (castNames.some(called)) return null;
  const named = here.find((p) => called(p.name));
  if (named) return named.id;
  // What somebody is, not every word about them: "night porter" is the porter, and the man who sells coffee is not "coffee".
  const byRole = here.find((p) => {
    const w = p.role.split(/[,;(]|\s(?:who|of|at|with|in|and|from|for|on)\s/i)[0].match(/\p{L}{4,}/gu)?.at(-1);
    return !!w && new RegExp(`(?<!\\p{L})(?:the|hey|excuse me|sorry),? (?:the )?${w}(?!\\p{L})|^["“]?${w},`, 'iu').test(last.text);
  });
  if (byRole) return byRole.id;
  // Their line was the last thing said, so an unaddressed answer is to them.
  const before = visible.at(-2)?.extra?.world?.personId;
  return before && here.some((p) => p.id === before) ? before : null;
}

/** The cast had no word in the last exchange either, so they speak after the walk-on this time. */
export function leadHasWaited(messages: ChatMessage[]): boolean {
  const visible = readable(messages);
  for (let i = visible.length - 2; i >= 0 && visible[i].controlledBy !== 'human'; i--) if (visible[i].speaker.type === 'character') return false;
  return true;
}

/** Is it time for another pass? */
export function passDue(tempo: WorldTempo, unread: ChatMessage[], jumped: boolean): boolean {
  return unread.length > 0 && (unread.length >= TEMPO[tempo].every || jumped);
}
