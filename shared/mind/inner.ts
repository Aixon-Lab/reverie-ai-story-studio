/**
 * What goes on inside, as one loop.
 *
 * Needs that can really be lost, people they have come to know, a picture of
 * themselves, things left unsettled and things resolved upon all compete for a
 * small stage. Only what gets on it touches the decision. A frightened mind has
 * a smaller stage, which is why somebody who swore to stay calm forgets it at
 * the moment it matters.
 *
 * `engine.ts` supplies feeling, impulse and habit; this supplies the rest of the
 * person. A newborn inner life is neutral: it moves nothing until something has
 * happened. Every part can be switched off, and `parts.test.ts` checks that
 * switching it off removes the behaviour it exists for. Constants are tuned.
 */
import { CUE_BY_ID, likeness } from './cues';
import type { Experience, MindState, Nature, Reaction, Response } from './types';

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const signed = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

export const NEEDS = ['safety', 'belonging', 'worth', 'control'] as const;
export type Need = (typeof NEEDS)[number];
export type Part = 'needs' | 'stage' | 'imagination' | 'self' | 'dwelling';

/** What a kind of act has brought from a kind of person. -1 bad .. 1 good. */
interface Tally { v: number; n: number }
interface Other extends Tally { by: Partial<Record<Manner, Tally>> }

/**
 * Something not finished with: done to them, done by them, or done for them.
 * `weight` is how much it presses, and time eases that. `peak` is how much it
 * meant, and only amends lower it, so whoever did it still brings it into the room.
 */
export interface Concern { id: string; kind: 'hurt' | 'regret' | 'kindness'; cues: string[]; who: string; did?: Response; weight: number; peak: number }
const REMAINS = 0.5;
const ease = (c: Concern, by: number) => { c.weight = Math.max(c.weight * by, REMAINS * c.peak); };
/** If this happens again, do that instead. */
export interface Plan { cues: string[]; who: string; instead: Response; not?: Response; weight: number; from: string }

export interface Inner {
  /** 0..1, how well each need is met. */
  needs: Record<Need, number>;
  others: Record<string, Other>;
  /** How they expect themselves to act, per kind of moment. */
  self: Record<string, Partial<Record<Response, number>>>;
  concerns: Concern[];
  plans: Plan[];
  /** They acted out of character, and noticed. Counts down in turns. */
  lapse?: { did: Response; expected: Response; proud: boolean; left: number };
  off?: Part[];
}

/** What the rest of the brain (memory, goals, body) brings to this moment. */
export interface Outside {
  /** -1..1 */
  mood?: number;
  /** 0..1, what the body has left. */
  strength?: number;
  goal?: { kind: string; text: string; urgency: number };
  /** -1..1, how memory has them feeling about whoever is in front of them. */
  bond?: number;
}

export type OnStage =
  | { on: 'moment'; bid: number }
  | { on: 'memory'; bid: number }
  | { on: 'need'; need: Need; bid: number }
  | { on: 'concern'; concern: Concern; bid: number }
  | { on: 'plan'; plan: Plan; bid: number }
  | { on: 'habit'; regretted: Response; bid: number }
  | { on: 'goal'; bid: number };

type Manner = 'fight' | 'stand' | 'yield' | 'away' | 'toward';
const MANNER: Record<Response, Manner> = {
  attack: 'fight', control: 'fight', assert: 'stand', solve: 'stand', protect: 'stand', appease: 'yield', freeze: 'yield', mask: 'yield',
  escape: 'away', withdraw: 'away', deflect: 'away', reach_out: 'toward', open_up: 'toward',
};
/** How much an act puts them in the other person's hands. */
const EXPOSED: Record<Manner, number> = { toward: 1, stand: 0.5, fight: 0.4, yield: 0.3, away: 0.1 };

/** What each act does for each need, if it goes as acts like it usually do. */
const FEEDS: Record<Response, Partial<Record<Need, number>>> = {
  attack: { safety: 0.3, control: 0.8, belonging: -0.7, worth: 0.2 }, assert: { control: 0.6, worth: 0.7, belonging: -0.1 }, control: { control: 0.9, safety: 0.3, belonging: -0.3 },
  escape: { safety: 0.9, worth: -0.2, belonging: -0.3 }, freeze: { control: -0.5 }, appease: { safety: 0.5, belonging: 0.3, worth: -0.6, control: -0.4 },
  mask: { safety: 0.3, worth: 0.3, belonging: -0.2 }, withdraw: { safety: 0.5, control: 0.2, belonging: -0.7 }, deflect: { safety: 0.2, worth: 0.1, belonging: 0.1 },
  reach_out: { belonging: 0.9, safety: 0.3, worth: -0.1 }, protect: { worth: 0.6, belonging: 0.4, control: 0.2, safety: -0.3 },
  open_up: { belonging: 1, worth: 0.1, safety: -0.3 }, solve: { control: 0.7, worth: 0.5 },
};

/** Which way a standing aim (shared/brain/volition.ts) tilts them. */
const AIMS: Record<string, Partial<Record<Response, number>>> = {
  pursue: { solve: 0.6, control: 0.5, assert: 0.5 }, repair: { reach_out: 0.7, open_up: 0.7, appease: 0.4, attack: -0.8, withdraw: -0.6 },
  confront: { assert: 1, appease: -0.7, mask: -0.6, deflect: -0.6 }, conceal: { deflect: 0.8, mask: 0.7, open_up: -1 }, withdraw: { withdraw: 0.7, escape: 0.6, open_up: -0.4 },
  test: { assert: 0.4, deflect: 0.3, open_up: -0.2 }, endure: { mask: 0.6, appease: 0.3 }, enjoy: { open_up: 0.4 },
};

/** How far the inner life can move a decision. Enough to matter, not enough for one bad evening to cure a habit. */
const SWAY = 0.55;
const MET = 0.7;
export const blankInner = (): Inner => ({ needs: { safety: MET, belonging: MET, worth: MET, control: MET }, others: {}, self: {}, concerns: [], plans: [] });

const has = (inner: Inner, part: Part) => !inner.off?.includes(part);

/** How much each need matters to this person. What was missing early is hungrier. */
function importance(state: MindState, nature: Nature): Record<Need, number> {
  const t = nature.temperament;
  const b = (k: keyof MindState['beliefs']) => state.beliefs[k].p;
  return {
    safety: clamp01(0.5 + 0.25 * t.fear + 0.2 * (b('peopleHarm') - 0.5)), belonging: clamp01(0.6 + 0.3 * t.sociability),
    worth: clamp01(0.6 + 0.2 * t.sensitivity + 0.3 * (0.5 - b('iMatter'))), control: clamp01(0.5 + 0.2 * t.control + 0.2 * t.anger),
  };
}

/** How alike a remembered moment is to this one, 0..1. */
const alike = (cues: Experience['cues'], ids: string[]) => cues.reduce((m, c) => Math.max(m, clamp01(c.strength) * Math.max(0, ...ids.map((id) => likeness(c.id, id)))), 0);

/** How it feels to be answered like that, -1..1. Being shut out or shamed counts in full; a threat counts as a warning. */
export const worthOf = (cues: Experience['cues']): number => {
  let good = 0; let bad = 0;
  for (const c of cues) {
    const k = CUE_BY_ID[c.id];
    if (!k) continue;
    good = Math.max(good, clamp01(c.strength) * k.good);
    bad = Math.max(bad, clamp01(c.strength) * k.threat * (k.hurts || (k.f.loss ?? 0) > 0.4 || (k.f.social ?? 0) > 0.6 ? 1 : 0.6));
  }
  return signed(good - bad);
};

/** What they think this person will give back for this kind of act. No history, no opinion. */
export function foresee(inner: Inner, who: string, act: Response, bond = 0): { v: number; n: number } {
  const o = inner.others[who];
  const general = ((o?.v ?? 0) * (o?.n ?? 0) + 0.6 * bond * 2) / ((o?.n ?? 0) + 2);
  const g = o?.by[MANNER[act]];
  return { v: ((g?.v ?? 0) * (g?.n ?? 0) + general * 2) / ((g?.n ?? 0) + 2), n: o?.n ?? 0 };
}

/** What they would bet on themselves doing. */
export function expectSelf(inner: Inner, cues: Experience['cues']): { act: Response; sure: number } | undefined {
  const sum: Partial<Record<Response, number>> = {}; let total = 0;
  for (const c of cues) for (const [id, acts] of Object.entries(inner.self)) {
    const like = likeness(c.id, id) * clamp01(c.strength);
    if (like > 0.3) for (const [r, n] of Object.entries(acts) as [Response, number][]) { sum[r] = (sum[r] ?? 0) + like * n; total += like * n; }
  }
  const best = (Object.entries(sum) as [Response, number][]).sort((x, y) => y[1] - x[1])[0];
  return best && total > 0.5 ? { act: best[0], sure: best[1] / total } : undefined;
}

export interface Thought { stage: OnStage[]; bias: Partial<Record<Response, number>>; crowdedOut?: Plan; expects?: { act: Response; sure: number } }

export function deliberate(state: MindState, nature: Nature, now: {
  cues: Experience['cues']; who?: string; threat: number; reward: number; arousal: number; brake: number; memory: number; outside?: Outside;
}): Thought {
  const inner = state.inner;
  if (!inner) return { stage: [], bias: {} };
  const who = now.who ?? '';
  const { cues, outside } = now;
  const clear = clamp01(now.brake / 0.6);
  const bids: OnStage[] = [{ on: 'moment', bid: 0.2 + Math.max(now.threat, now.reward) }];
  // Every loud thing in a moment asks for attention by itself: that is what being overwhelmed is.
  const loud = cues.map((c) => clamp01(c.strength) * Math.max(CUE_BY_ID[c.id]?.threat ?? 0, CUE_BY_ID[c.id]?.good ?? 0)).sort((x, y) => y - x).slice(1);
  for (const v of loud) bids.push({ on: 'moment', bid: 0.8 * v });
  if (now.memory > 0.25) bids.push({ on: 'memory', bid: 0.8 * now.memory });
  if (has(inner, 'needs')) {
    const matters = importance(state, nature);
    for (const need of NEEDS) bids.push({ on: 'need', need, bid: 1.6 * matters[need] * Math.max(0, MET - inner.needs[need]) });
  }
  if (has(inner, 'dwelling')) {
    for (const c of inner.concerns) bids.push({ on: 'concern', concern: c, bid: c.weight * (c.who === who ? 1 : Math.max(0.3, 0.8 * alike(cues, c.cues))) });
    // A resolution is a quiet thought. Anger can still reach it; panic cannot.
    const panic = 1 - 0.75 * clamp01((now.arousal - 0.62) / 0.12);
    for (const p of inner.plans) { const fit = alike(cues, p.cues) * (p.who === who ? 1 : 0.7); if (fit > 0.3) bids.push({ on: 'plan', plan: p, bid: p.weight * fit * (0.25 + 0.75 * clear) * panic }); }
  }
  const expects = has(inner, 'self') ? expectSelf(inner, cues) : undefined;
  const sorry = expects && inner.concerns.find((c) => c.kind === 'regret' && c.did && MANNER[c.did] === MANNER[expects.act] && alike(cues, c.cues) > 0.4);
  if (expects && sorry) {
    // "I am doing it again" replaces the plain memory of having done it.
    const at = bids.findIndex((b) => b.on === 'concern' && b.concern === sorry);
    if (at >= 0) bids.splice(at, 1);
    bids.push({ on: 'habit', regretted: sorry.did!, bid: 1.3 * sorry.weight * expects.sure * (0.4 + 0.6 * clear) * (sorry.who === who ? 1 : 0.4) });
  }
  if (outside?.goal) bids.push({ on: 'goal', bid: 0.75 * outside.goal.urgency * (1 - 0.6 * now.arousal) });

  const room = has(inner, 'stage') ? (now.arousal > 0.72 ? 2 : now.arousal > 0.45 ? 3 : 4) : Infinity;
  const stage = bids.filter((b) => b.bid > 0.12).sort((x, y) => y.bid - x.bid).slice(0, room);

  const bias: Thought['bias'] = {};
  const lean = (r: Response, by: number) => { bias[r] = (bias[r] ?? 0) + SWAY * by; };
  const acts = Object.keys(MANNER) as Response[];
  for (const s of stage) {
    // Nobody looks for a hug from the person hitting them.
    if (s.on === 'need') for (const r of acts) { const g = FEEDS[r][s.need] ?? 0; lean(r, 0.4 * s.bid * g * (MANNER[r] === 'toward' ? 1 - now.threat : 1)); }
    if (s.on === 'plan') { lean(s.plan.instead, 0.5 * s.bid); if (s.plan.not) lean(s.plan.not, -0.6 * s.bid); }
    if (s.on === 'habit') lean(s.regretted, -0.5 * s.bid);
    if (s.on === 'goal') for (const [r, v] of Object.entries(AIMS[outside!.goal!.kind] ?? {}) as [Response, number][]) lean(r, 0.3 * s.bid * v);
    if (s.on === 'concern' && s.concern.kind === 'kindness' && s.concern.who === who) { lean('open_up', 0.3 * s.bid); lean('reach_out', 0.2 * s.bid); lean('attack', -0.4 * s.bid); }
    if (s.on === 'concern' && s.concern.kind === 'hurt' && s.concern.who === who) {
      // While it is happening they protect themselves. Once it is quiet, it wants saying.
      const quiet = 1 - clamp01(now.threat / 0.4);
      const speaks = clamp01(0.5 + 0.35 * nature.temperament.anger - 0.35 * nature.temperament.fear + 0.4 * (state.beliefs.iMatter.p - 0.5));
      lean('assert', s.bid * (0.15 + 0.7 * quiet * speaks)); lean('withdraw', s.bid * (0.15 + 0.5 * quiet * (1 - speaks))); lean('open_up', -0.25 * s.bid);
    }
  }
  // Playing it out: what would this person do if I did that? Needs a clear head too.
  if (has(inner, 'imagination')) for (const r of acts) lean(r, 0.7 * clear * EXPOSED[MANNER[r]] * foresee(inner, who, r, outside?.bond).v);
  const missed = has(inner, 'dwelling') ? inner.plans.find((p) => alike(cues, p.cues) > 0.5 && !stage.some((s) => s.on === 'plan' && s.plan === p)) : undefined;
  return { stage, bias, crowdedOut: missed, expects };
}

/** What a moment does to what they need. Mutates `state`. */
export function feel(state: MindState, cues: Experience['cues'], r: Reaction): void {
  const inner = state.inner;
  if (!inner) return;
  const f = (k: 'body' | 'power' | 'social' | 'close' | 'loss' | 'trapped') => cues.reduce((m, c) => Math.max(m, clamp01(c.strength) * (CUE_BY_ID[c.id]?.f[k] ?? 0)), 0);
  const n = inner.needs;
  const move = (k: Need, by: number) => { n[k] = clamp01(n[k] + by + 0.03 * (MET - n[k])); };
  move('safety', 0.12 * r.reward * f('close') - 0.35 * r.threat * Math.max(f('body'), 0.7 * f('power')));
  move('belonging', 0.25 * r.reward * Math.max(f('close'), 0.6 * f('social')) - 0.35 * r.threat * Math.max(f('loss'), 0.8 * f('close')));
  move('worth', 0.25 * r.reward * f('social') - 0.35 * r.threat * f('social'));
  move('control', 0.1 * r.reward * f('power') - 0.35 * r.threat * Math.max(f('trapped'), 0.8 * f('power')));
  inner.concerns = inner.concerns.filter((c) => c.peak > 0.15);
  for (const c of inner.concerns) ease(c, 0.985);
  for (const p of inner.plans) p.weight *= 0.99;
  inner.plans = inner.plans.filter((p) => p.weight > 0.1);
  if (inner.lapse && --inner.lapse.left <= 0) delete inner.lapse;
}

const keep = (inner: Inner, seen: Omit<Concern, 'peak'>) => {
  const c: Concern = { ...seen, peak: seen.weight };
  const same = inner.concerns.find((x) => x.kind === c.kind && x.who === c.who && (c.kind === 'hurt' || x.did === c.did));
  if (same) { if (c.peak > same.peak) same.id = c.id; // what is remembered is the worst or the best of it, not the latest
    same.weight = clamp01(Math.max(same.weight, c.weight) + 0.1); same.peak = Math.max(same.peak, c.peak); same.cues = [...new Set([...c.cues, ...same.cues])].slice(0, 4); return; }
  inner.concerns = [...inner.concerns, c].sort((x, y) => y.weight - x.weight).slice(0, 6);
};

/**
 * They acted, and somebody answered. Compares what they expected of the other
 * person and of themselves with what they got. Mutates `state`.
 */
export function reckon(state: MindState, nature: Nature, x: { cues: Experience['cues']; who: string; did?: Response; harm: number; id: string }, was: Reaction, reply: { cues: Experience['cues']; value: number; from: string }, outcome: number): void {
  const inner = state.inner;
  if (!inner) return;
  const { did } = x;
  const ids = x.cues.filter((c) => c.strength > 0.3).map((c) => c.id);
  if (did && x.who && reply.from === x.who) {
    const surprise = Math.abs(reply.value - foresee(inner, x.who, did).v);
    const rate = 0.2 + 0.4 * surprise;
    const o = inner.others[x.who] ??= { v: 0, n: 0, by: {} };
    const g = o.by[MANNER[did]] ??= { v: 0, n: 0 };
    o.v = signed(o.v + 0.5 * rate * (reply.value - o.v)); o.n = Math.min(20, o.n + 1);
    g.v = signed(g.v + rate * (reply.value - g.v)); g.n = Math.min(12, g.n + 1);
  }
  if (x.who && x.harm > 0.45 && ids.length) keep(inner, { id: x.id, kind: 'hurt', cues: ids, who: x.who, weight: clamp01(x.harm * (0.8 + 0.2 * nature.temperament.sensitivity)) });
  const cared = Math.max(0, ...x.cues.map((c) => clamp01(c.strength) * (CUE_BY_ID[c.id]?.good ?? 0) * (c.id === 'helped' ? 1 : CUE_BY_ID[c.id]?.f.close ?? 0)));
  if (x.who && cared > 0.35 && x.harm < 0.3) keep(inner, { id: x.id, kind: 'kindness', cues: ids, who: x.who, weight: cared });
  if (did && ids.length) {
    // Making it stop is no comfort if what came back was worse than losing the argument.
    const cost = Math.max(-outcome, -reply.value * (MANNER[did] === 'fight' ? 1 : 0.5));
    // Somebody punished for trusting blames whoever punished them, unless they think that little of themselves.
    if (cost > 0.3 && (MANNER[did] !== 'toward' || state.beliefs.iMatter.p < 0.4)) keep(inner, { id: x.id, kind: 'regret', cues: ids, who: x.who, did, weight: clamp01(cost * (0.8 + 0.3 * nature.temperament.sensitivity)) });
    if (outcome > 0.2 && MANNER[did] !== 'yield') inner.needs.control = clamp01(inner.needs.control + 0.15 * outcome);
    const e = was.expects;
    if (e && has(inner, 'self') && e.sure > 0.4 && MANNER[e.act] !== MANNER[did]) {
      inner.lapse = { did, expected: e.act, proud: outcome >= 0, left: 3 };
      inner.needs.worth = clamp01(inner.needs.worth + (outcome >= 0 ? 0.08 : -0.12));
    }
    for (const id of ids) {
      const s = inner.self[id] ??= {};
      for (const r of Object.keys(s) as Response[]) s[r]! *= 0.88;
      s[did] = (s[did] ?? 0) + 1;
    }
    // Said out loud to somebody who takes it well, a thing weighs less.
    if (MANNER[did] === 'toward' && reply.value > 0.2) for (const c of inner.concerns) if (c.kind !== 'kindness') ease(c, 0.75);
  }
  const amends = Math.max(0, ...reply.cues.filter((c) => c.id === 'apology' || c.id === 'comforted' || c.id === 'held').map((c) => c.strength * (c.id === 'apology' ? 0.5 : 0.3)));
  if (reply.from) for (const c of inner.concerns) if (c.who === reply.from && c.kind !== 'kindness') { c.weight *= 1 - amends; c.peak *= 1 - amends; }
}

/**
 * Time passing with nobody there. What is unsettled comes back; some people go
 * round and round it and come out more afraid, some turn it over and come out
 * with a resolution. Mutates `state`.
 */
export function dwell(state: MindState, nature: Nature, nights: number, imagine: (cues: Experience['cues'], who: string) => [Response, number][]): void {
  const inner = state.inner;
  if (!inner) return;
  const t = nature.temperament;
  if (nights >= 1) delete inner.lapse;
  for (const k of NEEDS) if (k !== 'belonging') inner.needs[k] += (1 - Math.pow(0.7, nights)) * (MET - inner.needs[k]);
  // Company is the one need that time alone makes worse.
  inner.needs.belonging = clamp01(inner.needs.belonging - 0.02 * Math.min(nights, 14) * (1 + 0.6 * t.sociability));
  if (!has(inner, 'dwelling')) return;
  for (let i = 0; i < Math.min(14, Math.round(nights)); i++) {
    const c = inner.concerns.filter((x) => x.kind !== 'kindness' && x.weight > REMAINS * x.peak + 0.01).sort((x, y) => y.weight - x.weight)[0];
    if (!c) break;
    const cues = c.cues.map((id) => ({ id, strength: 1 }));
    const circles = 0.34 + 0.25 * t.fear - 0.3 * t.control + 0.3 * state.stress + 0.3 * (0.5 - state.beliefs.iCan.p);
    if (circles > 0.5) {
      c.weight = clamp01(c.weight + 0.12 * (1 - c.weight));
      state.stress = clamp01(state.stress + 0.02);
      state.mood = signed(state.mood - 0.05);
      if (c.kind === 'hurt') for (const id of c.cues) { const a = state.assoc[id]; if (a) a.threat = clamp01(a.threat + 0.03 * (1 - a.threat)); }
      // Sooner or later even worry wears out.
      if (i > 6) ease(c, 0.7);
      continue;
    }
    if (!inner.plans.some((p) => p.from === c.id)) {
      const avoid = c.did && MANNER[c.did];
      const best = imagine(cues, c.who).filter(([r]) => MANNER[r] !== avoid && MANNER[r] !== 'fight' && r !== 'freeze')
        .map(([r, p]) => [r, p + 0.25 * foresee(inner, c.who, r).v + (r === 'assert' || r === 'solve' ? 0.05 : 0)] as [Response, number]).sort((x, y) => y[1] - x[1])[0];
      if (best && c.kind === 'regret') inner.plans = [{ cues: c.cues, who: c.who, instead: best[0], not: c.did, weight: clamp01(0.7 + 0.3 * c.weight), from: c.id }, ...inner.plans].slice(0, 3);
    }
    ease(c, 0.7);
  }
}
