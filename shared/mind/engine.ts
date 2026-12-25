/**
 * Learning and reacting. One rule teaches the child and the adult.
 *
 * Learning follows Rescorla-Wagner error with Pearce-Hall associability; fear is
 * not erased by safety but held down by a second, context-bound memory, which is
 * why it can come back somewhere else, or after a fresh shock. What worked is
 * kept as a value per response. Constants marked `tuned` are ours, chosen for
 * story pace, and are not measurements of anybody.
 */
import { CUE_BY_ID, likeness } from './cues';
import { blankInner, deliberate, dwell, type Outside } from './inner';
import { BELIEFS, PROBES, RESPONSES, type Belief, type Experience, type Feeling, type MindState, type Nature, type Probe, type Reaction, type Response } from './types';

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const signed = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

/** How deeply something marks a person at an age. High early, never zero. (tuned) */
export const plasticityAt = (age: number) => 0.3 + 0.7 * Math.exp(-Math.max(0, age - 4) / 14);

/** Getting through by going quiet is not the same lesson as getting through by acting. */
const PASSIVE = new Set<Response>(['freeze', 'appease', 'mask', 'withdraw', 'deflect']);

export function blankMind(nature: Nature): MindState {
  const t = nature.temperament;
  const start: Record<Belief, number> = {
    peopleHarm: 0.35 + 0.08 * t.fear - 0.05 * t.sociability, iCan: 0.5 - 0.1 * t.fear + 0.06 * t.approach, iMatter: 0.55,
    helpComes: 0.55 + 0.05 * t.sociability, opennessPunished: 0.35 + 0.05 * t.fear, worldFair: 0.5,
  };
  return {
    assoc: {}, policy: {}, beliefs: Object.fromEntries(BELIEFS.map((b) => [b, { p: clamp01(start[b]), n: 1.5 }])) as MindState['beliefs'],
    arousal: 0.15, stress: 0.1, spent: 0, mood: 0, t: 0,
  };
}

type Cues = Experience['cues'];
const known = (cues: Cues) => cues.filter((c) => CUE_BY_ID[c.id] && c.strength > 0.05);
const strongest = (cues: Cues, value: (id: string) => number) => known(cues).reduce((m, c) => Math.max(m, clamp01(c.strength) * value(c.id)), 0);
/** How much of a feature (being trapped, being close…) this moment has. */
type Feature = keyof (typeof CUE_BY_ID)[string]['f'];
const feature = (cues: Cues, k: Feature) => strongest(cues, (id) => CUE_BY_ID[id].f[k] ?? 0);

/**
 * How much of a safe moment is taken in, by what they did in it. Somebody who
 * leaves, or placates, never finds out that nothing would have happened, which
 * is how a fear outlives its cause. The ordering is well supported; the numbers are ours.
 */
const EXPOSURE: Record<Response, number> = {
  escape: 0.05, withdraw: 0.2, appease: 0.3, attack: 0.3, mask: 0.4, freeze: 0.5, deflect: 0.5, control: 0.6, reach_out: 0.7, protect: 0.8, solve: 0.9, assert: 1, open_up: 1,
};

export const harmOf = (cues: Cues) => strongest(cues, (id) => (CUE_BY_ID[id].hurts ? CUE_BY_ID[id].threat : 0));
export const goodOf = (cues: Cues) => strongest(cues, (id) => CUE_BY_ID[id].good);
export const alarmOf = (cues: Cues) => strongest(cues, (id) => CUE_BY_ID[id].threat);

/** What a moment resembles, and what that was worth. */
function learnedAbout(state: MindState, id: string, context?: string): { threat: number; reward: number; safe: number; from?: string } {
  let threat = 0; let reward = 0; let safe = 0; let from: string | undefined;
  for (const [other, a] of Object.entries(state.assoc)) {
    const like = likeness(id, other);
    if (!like) continue;
    if (like * a.threat > threat) { threat = like * a.threat; from = a.from; }
    reward = Math.max(reward, like * a.reward);
    for (const [ctx, s] of Object.entries(a.safe)) {
      // Safety was learned about someone. Little of it carries to anyone else, and it fades unless renewed.
      const v = like * s.v * Math.exp(-(state.t - s.at) / 300) * (ctx === (context ?? '') ? 1 : 0.2);
      safe = Math.max(safe, v);
    }
  }
  return { threat, reward, safe, from };
}

function alarm(state: MindState, nature: Nature, cues: Cues, context?: string) {
  let rest = 1; let top = 0; let cue: string | undefined; let because: string | undefined;
  for (const c of known(cues)) {
    const innate = clamp01(CUE_BY_ID[c.id].threat * (1 + 0.3 * nature.temperament.fear));
    const l = learnedAbout(state, c.id, context);
    const v = clamp01(c.strength) * clamp01(1 - (1 - innate) * (1 - l.threat)) * (1 - 0.8 * l.safe);
    rest *= 1 - v;
    if (v > top) { top = v; cue = c.id; because = l.threat * (1 - l.safe) > 0.25 ? l.from : undefined; }
  }
  // The loudest thing sets the level; the others add to it without making every busy moment an emergency.
  return { threat: clamp01(top + 0.4 * ((1 - rest) - top)), cue, because };
}

/** Learn from something that happened. Mutates `state`. */
export function learn(state: MindState, nature: Nature, x: Experience, opts: { age?: number; source?: string } = {}): void {
  const marked = plasticityAt(opts.age ?? nature.age) * (1 + 0.4 * nature.temperament.sensitivity);
  const cues = known(x.cues);
  const harm = clamp01(x.harm ?? harmOf(cues));
  const good = clamp01(x.good ?? goodOf(cues));
  const ctx = x.context ?? '';
  state.t += 1;

  if (cues.length) {
    const expected = 1 - cues.reduce((r, c) => r * (1 - clamp01(c.strength) * learnedAbout(state, c.id, ctx).threat), 1);
    const held = Math.max(0, ...cues.map((c) => learnedAbout(state, c.id, ctx).safe));
    const error = harm - expected * (1 - held);
    for (const c of cues) {
      const s = clamp01(c.strength);
      const a = state.assoc[c.id] ??= { threat: 0, reward: 0, alpha: 0.6, safe: {}, fromSize: 0 };
      if (error > 0) {
        const step = marked * a.alpha * s * error * (1 - a.threat);
        a.threat = clamp01(a.threat + step);
        if (opts.source && step > a.fromSize) { a.from = opts.source; a.fromSize = step; }
        // One new shock undoes safety everywhere, most of all where it happened.
        for (const [k, v] of Object.entries(a.safe)) v.v *= 1 - error * (k === ctx ? 0.9 : 0.5);
      } else if (a.threat > 0.02) {
        const v = a.safe[ctx] ??= { v: 0, at: state.t };
        v.v = clamp01(v.v + 0.35 * Math.max(0.3, a.alpha) * s * -error * (1 - v.v) * (1 + 0.5 * (x.support ?? 0)) * 2 * (x.did ? EXPOSURE[x.did] : 1));
        v.at = state.t;
        a.threat = clamp01(a.threat * (1 - 0.03 * s * -error * (x.did ? EXPOSURE[x.did] : 1)));
      }
      a.reward = clamp01(a.reward + 0.4 * marked * a.alpha * s * (good - a.reward));
      a.alpha = Math.max(0.15, 0.7 * a.alpha + 0.3 * Math.abs(error));
    }
    if (x.did && x.outcome !== undefined) {
      const rate = Math.max(0.15, 0.45 * marked);
      for (const c of cues) {
        const p = (state.policy[c.id] ??= {})[x.did] ??= { q: 0, n: 0 };
        p.q = signed(p.q + rate * clamp01(c.strength) * (signed(x.outcome) - p.q));
        p.n += 1;
      }
    }
  }

  const believe = (b: Belief, target: number, weight: number) => {
    const e = state.beliefs[b];
    const w = weight * marked;
    if (w < 0.02) return;
    e.p = clamp01(e.p + (w / (e.n + w)) * (clamp01(target) - e.p));
    // Evidence piles up but never sets solid: a grown adult still moves, slowly.
    e.n = Math.min(14, e.n + w);
  };
  const has = (...ids: string[]) => cues.reduce((m, c) => (ids.includes(c.id) ? Math.max(m, clamp01(c.strength)) : m), 0);
  const people = Math.max(feature(cues, 'social'), feature(cues, 'close'), feature(cues, 'power'));
  believe('peopleHarm', 1, harm * people);
  believe('peopleHarm', 0, good * people * 0.6);
  if (x.did && x.outcome !== undefined) {
    // Going quiet teaches helplessness only if there was something to stand up to. A small success is still a success.
    if (PASSIVE.has(x.did)) believe('iCan', 0.3, Math.abs(x.outcome) * 0.4 * clamp01(2 * harm));
    else believe('iCan', x.outcome > 0 ? 1 : 0, Math.abs(x.outcome) * (x.outcome > 0 ? 0.9 : 0.5));
    if (x.did === 'reach_out' || (x.did === 'open_up' && has('asked_open', 'trusted', 'loved', 'desire') > 0)) believe('opennessPunished', (1 - signed(x.outcome)) / 2, Math.abs(x.outcome));
  } else if (harm > 0.4) believe('iCan', 0, harm * 0.4);
  believe('iMatter', 0, has('humiliated', 'rejected', 'abandoned', 'dismissed', 'criticised') * 0.8);
  believe('iMatter', 1, has('praised', 'loved', 'comforted', 'included', 'held', 'relied_on') * 0.7);
  if (x.support !== undefined) believe('helpComes', x.support, Math.max(0.3, harm));
  believe('worldFair', 0, has('injustice', 'betrayed') * 0.7);
  believe('worldFair', 1, has('won', 'apology', 'helped') * 0.4);
}

/** How the inborn person leans before anything has been learned. Scaled so that a lifetime of learning can outweigh it. (tuned) */
function instinct(nature: Nature, state: MindState, cues: Cues, threat: number, reward: number, coping: number, suspicion: number, wary: number): { lean: Record<Response, number>; fear: number; anger: number } {
  const t = nature.temperament;
  const b = (k: Belief) => state.beliefs[k].p;
  const f = (k: Feature) => feature(cues, k);
  const has = (...ids: string[]) => cues.reduce((m, c) => (ids.includes(c.id) ? Math.max(m, clamp01(c.strength)) : m), 0);
  const [body, power, social, close, loss, trapped] = [f('body'), f('power'), f('social'), f('close'), f('loss'), f('trapped')];
  const wronged = Math.max(power, f('moral'), social * 0.7);
  const anger = threat * clamp01(0.3 + 0.9 * (coping - 0.4) + 0.4 * t.anger + 0.25 * wronged);
  const fear = threat * clamp01(0.7 - 0.9 * (coping - 0.4) + 0.3 * t.fear);
  const overwhelmed = clamp01((threat - 0.65) / 0.35) * (1 - coping);
  const sore = threat * Math.max(close, loss);
  return {
    fear, anger,
    lean: {
      // Cornered things bite: with no way out, some fear becomes attack.
      attack: anger * (0.35 + 0.5 * body) + 0.35 * fear * trapped * (0.5 + 0.5 * t.anger),
      assert: anger * (0.85 - 0.35 * body) + 0.1 * t.approach,
      control: anger * 0.5 * (0.6 + 0.4 * power) + 0.05 * t.approach,
      escape: fear * (0.9 - 0.75 * trapped) * (0.6 + 0.4 * body),
      freeze: fear * (0.22 + 0.22 * trapped + 0.5 * overwhelmed),
      appease: fear * (0.3 + 0.35 * power + 0.2 * close),
      mask: threat * social * 0.42 + 0.12 * sore + 0.55 * suspicion,
      withdraw: 0.5 * sore * (0.6 + 0.6 * b('peopleHarm')) + 0.7 * suspicion - 0.12 * t.sociability,
      deflect: 0.38 * social * threat * (1 - threat) * 2 + 0.25 * has('teased', 'play') + 0.55 * suspicion + 0.7 * reward * social * (1 - b('iMatter')),
      reach_out: (0.45 * sore + 0.3 * fear) * (0.3 + 0.9 * b('helpComes')) + 0.08 * t.sociability,
      protect: has('other_hurt', 'injustice') * (0.55 + 0.2 * t.approach),
      open_up: Math.max(reward * close, reward * social * 0.7, has('asked_open') * 0.45) * (1.1 - b('opennessPunished') * 1.1) * (1 - 0.75 * wary) + 0.06 * t.sociability,
      solve: has('challenged', 'novel', 'failure', 'money_fear', 'relied_on') * (0.45 + 0.2 * t.control),
    },
  };
}

function valueOf(state: MindState, cues: Cues, r: Response): number {
  let sum = 0; let weight = 0;
  for (const c of known(cues)) for (const [other, table] of Object.entries(state.policy)) {
    const p = table[r];
    const w = p ? likeness(c.id, other) * clamp01(c.strength) * Math.min(1, p.n / 3) : 0;
    sum += w * (p?.q ?? 0); weight += w;
  }
  return weight ? (sum / weight) * Math.min(1, weight) : 0;
}

/** What acting on the first impulse would cost, as far as a clear head can see. */
const FORESIGHT: Partial<Record<Response, number>> = { attack: -0.35, escape: -0.08, freeze: -0.15, assert: 0.1, solve: 0.12, mask: 0.08, open_up: 0.04 };

/** What this moment does to this person. `roll` 0..1 adds the unpredictability of a real one; omit it for the likeliest. */
export function react(state: MindState, nature: Nature, moment: { cues: Cues; context?: string; roll?: number; outside?: Outside }): Reaction {
  const { cues } = moment;
  const t = nature.temperament;
  const b = (k: Belief) => state.beliefs[k].p;
  const felt = alarm(state, nature, cues, moment.context);
  const close = feature(cues, 'close');
  const kindness = goodOf(cues);
  // To someone who has learned that people harm, closeness is itself a warning, until this person has proved safe.
  const trustHere = Math.max(0, ...known(cues).map((c) => learnedAbout(state, c.id, moment.context).safe));
  const wary = clamp01((0.6 * b('peopleHarm') + 0.4 * (1 - b('helpComes')) - 0.5) * 2.2) * (1 - trustHere);
  const suspicion = kindness * Math.max(close, 0.4) * wary;
  const { mood = 0, strength = 1 } = moment.outside ?? {};
  const threat = clamp01((felt.threat + 0.6 * suspicion * (1 - felt.threat)) * (1 - 0.12 * mood));
  const reward = clamp01(kindness * (1 - 0.6 * wary) * (1 + 0.2 * t.approach));
  const body = feature(cues, 'body');
  const coping = clamp01(0.1 + 0.55 * b('iCan') + (0.4 * nature.power - 0.1) * Math.max(0.3, body) + 0.1 * t.control
    // Having once made it stop is worth more than any opinion of oneself.
    + 0.35 * Math.max(0, valueOf(state, cues, 'attack'), valueOf(state, cues, 'assert'), valueOf(state, cues, 'control'))
    // People size each other up. What works on the weak is not tried on the strong.
    - 0.4 * strongest(cues, (id) => (id === 'outmatched' ? 1 : 0)) + 0.25 * strongest(cues, (id) => (id === 'has_upper_hand' ? 1 : 0))
    - 0.2 * state.stress - 0.15 * state.spent - 0.15 * threat - 0.2 * (1 - strength));
  const arousal = clamp01(0.45 * state.arousal + 0.8 * Math.max(threat, 0.7 * reward) * (1 + 0.2 * t.fear));
  const { lean, fear, anger } = instinct(nature, state, cues, threat, reward, coping, suspicion, wary);

  // Learned value counts in proportion to how much this moment matters at all.
  const stake = 0.35 + 0.65 * Math.max(threat, reward);
  const urge = {} as Record<Response, number>;
  // Weapons, numbers and size take the point out of hitting back, however well it once worked.
  const outmatched = strongest(cues, (id) => (id === 'outmatched' ? 1 : 0));
  for (const r of RESPONSES) urge[r] = lean[r] + 0.75 * stake * valueOf(state, cues, r) - (r === 'attack' ? 0.6 * outmatched : 0);

  // Nobody can step in for somebody who is not there.
  if (!known(cues).some((c) => CUE_BY_ID[c.id].f.moral || c.id === 'other_hurt')) urge.protect = -1;

  // The brake: weaker when stressed, spent, or past the point where thinking works.
  const brake = clamp01((0.6 + 0.35 * t.control) * (1 - 0.5 * state.stress) * (1 - 0.5 * state.spent) * (1 - 1.4 * Math.max(0, arousal - 0.6)) * (0.7 + 0.3 * strength));
  const u = nature.upbringing;
  const rules: Partial<Record<Response, number>> = {
    attack: 0.25 * u.anger - 0.2 * u.obedience, assert: 0.18 * u.anger - 0.15 * u.obedience, control: 0.1 * u.anger,
    escape: 0.12 * u.fear, freeze: 0.08 * u.fear, appease: 0.2 * u.obedience, reach_out: 0.2 * u.need, open_up: 0.2 * u.affection, mask: -0.1 * (u.fear + u.need) / 2,
  };
  const thought = deliberate(state, nature, { cues: known(cues), who: moment.context, threat, reward, arousal, brake, memory: felt.because ? felt.threat : 0, outside: moment.outside });
  const considered = {} as Record<Response, number>;
  for (const r of RESPONSES) considered[r] = urge[r] + (thought.bias[r] ?? 0) + brake * ((FORESIGHT[r] ?? 0) * Math.max(0.3, threat) + (rules[r] ?? 0));

  const top = (s: Record<Response, number>) => RESPONSES.reduce((x, r) => (s[r] > s[x] ? r : x));
  const impulse = top(urge);
  const heat = 0.05 + 0.05 * arousal;
  const peak = Math.max(...Object.values(considered));
  const exp = RESPONSES.map((r) => [r, Math.exp((considered[r] - peak) / heat)] as [Response, number]);
  const total = exp.reduce((n, [, v]) => n + v, 0);
  const odds = exp.map(([r, v]) => [r, v / total] as [Response, number]).sort((x, y) => y[1] - x[1]);
  let act = odds[0][0];
  if (moment.roll !== undefined) {
    let left = moment.roll;
    act = odds.find(([, p]) => (left -= p) < 0)?.[0] ?? act;
  }
  return {
    feeling: nameFeeling(state, cues, { threat, reward, fear, anger, suspicion }),
    threat, reward, arousal, coping, impulse, act, heldBack: act !== impulse, odds, cue: felt.cue ?? known(cues)[0]?.id, because: felt.because,
    stage: thought.stage, forgot: thought.crowdedOut, expects: thought.expects,
  };
}

function nameFeeling(state: MindState, cues: Cues, x: { threat: number; reward: number; fear: number; anger: number; suspicion: number }): Feeling {
  const has = (...ids: string[]) => cues.some((c) => ids.includes(c.id) && c.strength > 0.35);
  if (x.reward > x.threat && x.reward > 0.15) {
    if (has('comforted', 'helped', 'apology') && (state.arousal > 0.4 || state.stress > 0.4)) return 'relief';
    if (has('desire')) return 'desire';
    if (has('praised', 'won', 'relied_on')) return 'pride';
    if (has('novel', 'challenged', 'tempted')) return 'curiosity';
    return 'warmth';
  }
  if (x.threat < 0.2) return x.suspicion > 0.1 ? 'unease' : 'calm';
  if (has('own_wrong')) return 'guilt';
  if (has('death')) return 'grief';
  if (x.anger > x.fear * 1.1) return 'anger';
  if (has('humiliated', 'criticised', 'accused') && state.beliefs.iMatter.p < 0.5) return 'shame';
  if (has('rejected', 'abandoned', 'betrayed', 'dismissed', 'rival')) return 'hurt';
  return x.threat > 0.35 ? 'fear' : 'unease';
}

/** Let the moment pass through the body. Mutates `state`. */
export function settle(state: MindState, r: Reaction, harm: number, good: number): void {
  state.arousal = r.arousal;
  state.stress = clamp01(state.stress + 0.1 * harm + 0.03 * r.threat - 0.05 * good - 0.008);
  state.spent = clamp01(state.spent + (r.heldBack ? 0.08 : -0.03));
  state.mood = signed(0.8 * state.mood + 0.3 * (good - harm) - 0.05 * r.threat);
}

/** A night, or longer, with nothing happening. With `nature`, they also lie awake. Mutates `state`. */
export function rest(state: MindState, nights = 1, nature?: Nature): void {
  if (nature) dwell(state, nature, nights, (cues, context) => react({ ...state, arousal: 0.15 }, nature, { cues, context }).odds);
  const k = Math.pow(0.75, nights);
  state.arousal = 0.15 + (state.arousal - 0.15) * Math.pow(0.1, nights);
  state.stress = 0.1 + (state.stress - 0.1) * k;
  state.spent = 0;
  state.mood *= k;
  // Safety fades a little with time apart, which is how an old fear can return by itself.
  state.t += 6 * Math.min(nights, 20);
}

const TIMES = { 1: 1, 2: 4, 3: 10 } as const;

/** Live the life and return the adult. */
export function grow(nature: Nature): MindState {
  const state = blankMind(nature);
  let worn = 0;
  for (const e of [...nature.life].sort((a, b) => a.age - b.age)) {
    for (let i = 0; i < TIMES[e.often]; i++) {
      // If the life does not say what they did, the person they were by then decides.
      const r = react(state, nature, { cues: e.cues, context: e.context });
      learn(state, nature, { ...e, did: e.did ?? (e.outcome === undefined ? undefined : r.act) }, { age: e.age, source: e.id });
      settle(state, r, e.harm ?? harmOf(e.cues), e.good ?? goodOf(e.cues));
    }
    worn = clamp01(worn * 0.85 + 0.12 * (e.harm ?? harmOf(e.cues)) * e.often);
    rest(state, 20);
  }
  state.stress = clamp01(0.1 + 0.6 * worn);
  state.arousal = 0.15;
  const inner = state.inner = blankInner();
  fit(state, nature);
  // They know themselves as the person the life made.
  for (const p of PROBES) {
    const { odds } = react(state, nature, { cues: probe(p) });
    for (const id of PROBE_CUES[p]) for (const [r, v] of odds) if (v > 0.05) (inner.self[id] ??= {})[r] = 3 * v;
  }
  return state;
}

const PROBE_CUES: Record<Probe, string[]> = {
  attacked: ['struck', 'cornered'], shouted_at: ['raised_voice'], mocked: ['humiliated'], ordered: ['ordered', 'authority'], blamed: ['accused'],
  rejected: ['rejected'], comforted: ['comforted', 'held'], asked_feelings: ['asked_open'], praised: ['praised'], sees_cruelty: ['other_hurt', 'injustice'],
};
export const probe = (p: Probe): Cues => PROBE_CUES[p].map((id) => ({ id, strength: 1 }));

/**
 * The card is the evidence. Where the grown adult would not do what the card's
 * adult plainly does, the years the life left out are filled with whatever habit
 * accounts for it. The fears and beliefs behind it stay as the life made them.
 */
function fit(state: MindState, nature: Nature): void {
  for (const b of BELIEFS) {
    const told = nature.outlook?.[b];
    if (told !== undefined) state.beliefs[b] = { p: 0.25 * state.beliefs[b].p + 0.75 * told, n: Math.max(5, state.beliefs[b].n) };
  }
  for (let round = 0; round < 24; round++) {
    let settled = true;
    for (const p of PROBES) {
      const want = nature.portrait?.[p];
      if (!want) continue;
      const got = react(state, nature, { cues: probe(p) });
      if (got.odds[0][0] === want && got.odds[0][1] >= 0.45) continue;
      settled = false;
      for (const id of PROBE_CUES[p]) {
        const table = state.policy[id] ??= {};
        const good = table[want] ??= { q: 0, n: 0 };
        good.q = signed(good.q + 0.2); good.n = Math.max(3, good.n);
        const rival = got.odds.find(([r]) => r !== want)![0];
        const bad = table[rival] ??= { q: 0, n: 0 };
        bad.q = signed(bad.q - 0.1); bad.n = Math.max(3, bad.n);
      }
    }
    if (settled) return;
  }
}

/** What happened to the threat once they had acted: the lesson in whatever came next. */
export function outcomeOf(before: Cues, after: Cues): number {
  return signed(alarmOf(before) - alarmOf(after) + goodOf(after) - harmOf(after) * 0.5);
}
