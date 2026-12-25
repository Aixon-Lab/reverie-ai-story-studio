/** The mind in words: for the character's own prompt, for the people who plan offstage lives, and for the Mind page. */
import { CUE_BY_ID } from './cues';
import { probe, react } from './engine';
import { foresee, type Need, type Outside } from './inner';
import type { Belief, Feeling, MindState, Nature, Probe, Reaction, Response } from './types';

/** What each response looks like from outside. Plain, so the writer finds the particular. */
export const DOES: Record<Response, string> = {
  attack: 'hits out, with hands or with the thing that will hurt most', assert: 'stands their ground and says so', control: 'takes charge and manages the other person',
  escape: 'gets away, or gets as far as the room allows', freeze: 'goes still and quiet, answers late or not at all', appease: 'gives in, soothes, says what will calm it',
  mask: 'shows nothing and carries on as if it did not land', withdraw: 'goes cold and shuts the other person out', deflect: 'jokes or changes the subject',
  reach_out: 'turns to somebody for help or comfort', protect: 'steps in for whoever is being hurt', open_up: 'lets it in and answers honestly', solve: 'gets practical',
};
const URGE: Record<Response, string> = {
  attack: 'hit back', assert: 'stand up to it', control: 'take control', escape: 'get out', freeze: 'go still', appease: 'smooth it over', mask: 'hide it', withdraw: 'shut them out',
  deflect: 'joke it away', reach_out: 'reach for somebody', protect: 'step in', open_up: 'let it in', solve: 'fix it',
};
const DEGREE = (v: number) => (v > 0.75 ? 'overwhelming' : v > 0.5 ? 'strong' : v > 0.3 ? 'clear' : 'faint');
const FELT: Record<Feeling, string> = {
  fear: 'fear', anger: 'anger', shame: 'shame', hurt: 'hurt', grief: 'grief', warmth: 'warmth', desire: 'desire', pride: 'pride', guilt: 'guilt', relief: 'relief', curiosity: 'curiosity', unease: 'unease', calm: 'calm',
};
const HOLDS: Record<Belief, [string, string]> = {
  peopleHarm: ['expects people to hurt them sooner or later', 'expects no harm from people'],
  iCan: ['trusts their own ability to handle things', 'does not believe they can change how things go'],
  iMatter: ['knows their own worth', 'suspects they are not worth much'],
  helpComes: ['expects help if they ask', 'does not expect anybody to come'],
  opennessPunished: ['has learned that what they confess gets used', 'has found that honesty is safe'],
  worldFair: ['thinks things mostly come out fair', 'thinks fairness is for other people'],
};

/** The beliefs that set this person apart, strongest first. */
export function creed(state: MindState, n = 3): string[] {
  return (Object.keys(HOLDS) as Belief[]).filter((b) => state.beliefs[b].n > 2.5)
    .map((b) => ({ b, d: state.beliefs[b].p - 0.5 })).filter((x) => Math.abs(x.d) > 0.17)
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, n).map((x) => HOLDS[x.b][x.d > 0 ? 0 : 1]);
}

/** What the past that woke up was: a life event, or something from this story. */
export function sourceOf(id: string | undefined, nature: Nature, said?: (messageId: string) => string | undefined): string | undefined {
  if (!id) return undefined;
  return nature.life.find((e) => e.id === id)?.gist ?? said?.(id);
}

const LACKS: Record<Need, string> = {
  safety: 'has not felt safe for a while', belonging: 'has had nobody close for a while', worth: 'has been made to feel small lately', control: 'has had little say in anything lately',
};

/**
 * What is on their mind besides the moment itself, most pressing first, for the
 * Mind page. Deliberately not in the writer's prompt: these thoughts already
 * moved the decision, and in blind comparisons spelling them out as well did not
 * reliably make the reply better.
 */
export function onMind(input: { name: string; nature: Nature; state: MindState; now: Reaction | null; who?: { key: string; name: string }; said?: (messageId: string) => string | undefined }): string[] {
  const { name, nature, state, now, who } = input;
  const inner = state.inner;
  if (!inner || !now) return [];
  const out: string[] = [];
  const event = (id: string) => sourceOf(id, nature, input.said)?.replace(/[.!?]+$/, '');
  const held = now.stage.flatMap((s) => (s.on === 'concern' && s.concern.id !== now.because ? [s.concern] : []));
  const sore = held.find((c) => c.kind !== 'kindness'); const kind = held.find((c) => c.kind === 'kindness');
  const what = sore && event(sore.id); const gift = kind && event(kind.id);
  if (what) out.push(`Unfinished, and in the room whether or not anybody says it: ${sore!.kind === 'regret' ? `how ${name} answered ` : ''}${what}.`);
  if (gift) out.push(`${name} has not forgotten ${gift}.`);
  if (now.forgot?.not) out.push(`${name} had sworn never to ${URGE[now.forgot.not]} like that again. Right now it does not even come to mind; afterwards it will.`);
  else {
    const sworn = now.stage.find((s) => s.on === 'plan');
    const habit = now.stage.find((s) => s.on === 'habit');
    if (sworn?.on === 'plan' && sworn.plan.not) out.push(`Last time, ${name} chose to ${URGE[sworn.plan.not]}, and has sworn not to again.`);
    else if (habit?.on === 'habit') out.push(`${name} is close to doing it again, to ${URGE[habit.regretted]}, and knows where that led.`);
  }
  if (inner.lapse) out.push(inner.lapse.proud ? `${name} has just surprised themselves by not being who they usually are.` : `${name} is unsettled by how they just acted. It was not like them.`);
  const lack = now.stage.find((s) => s.on === 'need');
  if (lack?.on === 'need' && inner.needs[lack.need] < 0.4) out.push(`${name} ${LACKS[lack.need]}.`);
  if (who) {
    const f = foresee(inner, who.key, 'open_up');
    if (f.n >= 3 && Math.abs(f.v) > 0.25) out.push(f.v > 0 ? `Going by before, ${who.name} would take it well if ${name} were honest.` : `Going by before, ${who.name} would make ${name} pay for being honest.`);
  }
  return [...new Set(out)];
}

export function composeMind(input: {
  name: string; who?: { key: string; name: string }; nature: Nature; state: MindState; now: Reaction | null; rough?: boolean; outside?: Outside; said?: (messageId: string) => string | undefined;
}): string {
  const { name, state, now } = input;
  const lines: string[] = [];
  if (now && input.rough) {
    // Nobody has read the message properly yet. The writer is about to, so give them the whole pattern and let them see which of it applies.
    const { who } = input;
    lines.push(`How ${name} is${who ? ` with ${who.name} now` : ''}, whenever one of these is what just happened (most messages are none of them):`,
      ...habits(input.nature, state, { context: who?.key, outside: input.outside }).map((h) => `- ${h.when}: ${FELT[h.feeling]}, then ${DOES[h.does]}${h.also ? `, or else ${DOES[h.also]}` : ''}`));
  } else if (now && Math.max(now.threat, now.reward) >= 0.18) {
    const level = Math.max(now.threat, now.reward);
    lines.push(`In the body first: ${DEGREE(level)} ${FELT[now.feeling]}.`);
    const past = sourceOf(now.because, input.nature, input.said);
    if (past) lines.push(`It wakes something old: ${past.replace(/[.!?]+$/, '')}. ${name} may not notice that is why.`);
    // People rarely do one thing. Whatever nearly won is still in the room.
    const also = now.odds.find(([r, p]) => r !== now.act && p >= 0.12)?.[0];
    lines.push(now.heldBack
      ? `First impulse: ${URGE[now.impulse]}. They catch it. Instead ${name} ${DOES[now.act]}. The caught impulse still shows somewhere.`
      : `${name} ${DOES[now.act]}${also ? `, with some of this in it: ${DOES[also]}` : ''}.`);
  }
  const holds = creed(state, 2);
  const carry = [
    state.stress > 0.55 ? 'worn thin, with little patience left' : '',
    state.arousal > 0.6 ? 'still wound up from what came before' : '',
    state.mood < -0.35 ? 'low' : state.mood > 0.35 ? 'in good spirits' : '',
  ].filter(Boolean);
  if (holds.length) lines.push(`Underneath, ${name} ${holds.join(' and ')}.`);
  if (carry.length) lines.push(`Right now: ${carry.join(', ')}.`);
  if (!lines.length) return '';
  return [
    `[HOW ${name.toUpperCase()} TAKES THIS]`, ...lines,
    `This settles which way ${name} leans. The card settles how: their own humour, work, manners and words, in a way nobody else would do it. Notice what the other person needs or means, and answer that too. Never name any of this, explain it, or bring up the past unless they would say it aloud. Story direction and the facts of the scene come first.`,
  ].join('\n');
}

const HABITS: [Probe, string][] = [['attacked', 'attacked or grabbed'], ['shouted_at', 'shouted at'], ['mocked', 'mocked'], ['rejected', 'turned away'], ['comforted', 'comforted'], ['asked_feelings', 'asked how they feel']];

/** In general, or, given who and what today is like, with this person and today. */
export function habits(nature: Nature, state: MindState, today: { context?: string; outside?: Outside } = {}): { when: string; does: Response; also?: Response; odds: number; feeling: Feeling }[] {
  return HABITS.map(([p, when]) => {
    const r = react(state, nature, { cues: probe(p), ...today });
    return { when, does: r.odds[0][0], also: r.odds[1]?.[1] >= 0.2 ? r.odds[1][0] : undefined, odds: r.odds[0][1], feeling: r.feeling };
  });
}

/** What they would be living on between scenes: the need that is emptiest. */
function going(state: MindState): string {
  const needs = state.inner?.needs;
  const low = needs && (Object.entries(needs) as [Need, number][]).sort((x, y) => x[1] - y[1])[0];
  const L = low && low[1] < 0.5 ? LACKS[low[0]] : '';
  return L ? ` ${L[0].toUpperCase()}${L.slice(1)}.` : '';
}

/** One line for whoever decides what this person does when nobody is watching. */
export function temperLine(nature: Nature, state: MindState): string {
  const h = habits(nature, state).filter((x) => ['shouted at', 'mocked', 'turned away', 'comforted'].includes(x.when));
  return `${h.map((x) => `when ${x.when}, tends to ${URGE[x.does]}`).join('; ')}.${creed(state, 3).map((c) => ` ${c[0].toUpperCase()}${c.slice(1)}.`).join('')}${going(state)}`;
}

export interface MindView {
  formed: boolean;
  forming: boolean;
  age: number;
  life: { id: string; age: number; gist: string; often: 1 | 2 | 3; source: 'card' | 'inferred' }[];
  /** How they meet each kind of moment, before the story and now. */
  ways: { when: string; before: string; now: string; feeling: Feeling; changed: boolean }[];
  /** 0..1, with the plain reading of whichever side they are on. */
  beliefs: { id: Belief; low: string; high: string; before: number; now: number }[];
  /** What this story has taught them to be wary of. */
  learned: { what: string; from: string }[];
  stress: number; arousal: number; mood: number; spent: number;
  /** What is on their mind besides the moment, most pressing first. */
  onMind: string[];
  /** 0..1, how well each need is met. */
  needs: Record<Need, number>;
  /** What the last thing said to them does to them, if they have not answered yet. */
  moment?: { what: string; feeling: Feeling; impulse: string; act: string; heldBack: boolean; past?: string };
}

const POLES: Record<Belief, [string, string]> = {
  peopleHarm: ['People are safe', 'People will hurt me'], iCan: ['Nothing I do helps', 'I can handle it'], iMatter: ['I am not worth much', 'I am worth something'],
  helpComes: ['Nobody comes', 'Somebody will come'], opennessPunished: ['Honesty is safe', 'What I confess gets used'], worldFair: ['Life is unfair', 'Life is fair'],
};

export function mindView(input: {
  name: string; who?: { key: string; name: string }; nature: Nature; adult: MindState; state: MindState; now: Reaction | null; formed: boolean; forming: boolean; said: (messageId: string) => string | undefined;
}): MindView {
  const { nature, adult, state, now } = input;
  const was = habits(nature, adult);
  return {
    formed: input.formed, forming: input.forming, age: nature.age,
    life: nature.life.map(({ id, age, gist, often, source }) => ({ id, age, gist, often, source })),
    ways: habits(nature, state).map((h, i) => ({ when: h.when, before: DOES[was[i].does], now: DOES[h.does], feeling: h.feeling, changed: was[i].does !== h.does })),
    beliefs: (Object.keys(POLES) as Belief[]).map((id) => ({ id, low: POLES[id][0], high: POLES[id][1], before: adult.beliefs[id].p, now: state.beliefs[id].p })),
    learned: Object.entries(state.assoc).filter(([id, a]) => a.threat - (adult.assoc[id]?.threat ?? 0) > 0.12 && a.from && !nature.life.some((e) => e.id === a.from))
      .sort((x, y) => y[1].threat - x[1].threat).slice(0, 5).map(([id, a]) => ({ what: CUE_BY_ID[id].what, from: input.said(a.from!) ?? 'something no longer in the story' })),
    stress: state.stress, arousal: state.arousal, mood: state.mood, spent: state.spent,
    onMind: onMind(input), needs: state.inner?.needs ?? { safety: 0.7, belonging: 0.7, worth: 0.7, control: 0.7 },
    moment: now && now.cue && Math.max(now.threat, now.reward) >= 0.18 ? {
      what: CUE_BY_ID[now.cue]?.what ?? '', feeling: now.feeling, impulse: URGE[now.impulse], act: DOES[now.act], heldBack: now.heldBack, past: sourceOf(now.because, nature, input.said),
    } : undefined,
  };
}
