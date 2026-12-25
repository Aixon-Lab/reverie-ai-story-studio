/**
 * A mind that has had a life.
 *
 * `shared/brain` is what a character remembers and `shared/psyche` is what they
 * are carrying. This is what living has taught them: which moments mean danger,
 * which reactions have worked, what they expect of people. A card is turned into
 * a life, the life is run through the same learning rule the story uses, and the
 * adult is whatever comes out. The same childhood can therefore end in somebody
 * who freezes or in somebody who swings first.
 *
 * Nothing here calls a model. See MIND.md.
 */

import type { Inner, OnStage, Plan } from './inner';

/** What a person does about a moment. */
export const RESPONSES = [
  'attack', 'assert', 'control', 'escape', 'freeze', 'appease', 'mask', 'withdraw', 'deflect', 'reach_out', 'protect', 'open_up', 'solve',
] as const;
export type Response = (typeof RESPONSES)[number];

/** Inborn, -1..1. Biases learning and reaction; never decides either alone. */
export interface Temperament {
  /** Alarm: how loudly danger registers. */
  fear: number;
  /** How readily being blocked turns to anger. */
  anger: number;
  /** Pull toward reward and novelty. */
  approach: number;
  /** Company as fuel rather than effort. */
  sociability: number;
  /** Effortful control: the ability to not do the first thing. */
  control: number;
  /** How deeply experience marks them, for better and for worse. */
  sensitivity: number;
}

/** Learned expectations, 0..1, each with the weight of evidence behind it. */
export const BELIEFS = ['peopleHarm', 'iCan', 'iMatter', 'helpComes', 'opennessPunished', 'worldFair'] as const;
export type Belief = (typeof BELIEFS)[number];

/** How acceptable it was, where they come from, to let each thing show. -1 forbidden .. 1 expected. */
export interface Upbringing { anger: number; fear: number; need: number; affection: number; obedience: number }

/** One thing that happened, in the form every rule here learns from. */
export interface Experience {
  cues: { id: string; strength: number }[];
  /** What they did. Absent when nothing was done. */
  did?: Response;
  /** What came of what they did: -1 it made things worse .. 1 it worked. */
  outcome?: number;
  /** 0..1, how bad or good it was in itself. Defaults to what the cues mean. */
  harm?: number;
  good?: number;
  /** Somebody was there for them, 0..1. */
  support?: number;
  /** Who or where: extinction and safety are learned about these, not in general. */
  context?: string;
}

export interface LifeEvent extends Experience {
  id: string;
  age: number;
  /** How often: 1 once, 2 sometimes, 3 for years. */
  often: 1 | 2 | 3;
  /** Plain words, for the character and the Mind page. */
  gist: string;
  /** Whether the card says so or it was inferred from who the card says they are. */
  source: 'card' | 'inferred';
}

/** Everything a person is born with and grew up in. The only part a model writes, once. */
export interface Nature {
  version: 1;
  temperament: Temperament;
  upbringing: Upbringing;
  /** How physically able they are to win a fight, 0..1. */
  power: number;
  age: number;
  life: LifeEvent[];
  /** What the card's adult visibly does in a few test moments. The grown mind is fitted to these. */
  portrait?: Partial<Record<Probe, Response>>;
  /** What the card's adult believes, 0..1, where the card gives an idea. */
  outlook?: Partial<Record<Belief, number>>;
}

export const PROBES = ['attacked', 'shouted_at', 'mocked', 'ordered', 'blamed', 'rejected', 'comforted', 'asked_feelings', 'praised', 'sees_cruelty'] as const;
export type Probe = (typeof PROBES)[number];

interface Association {
  /** Learned danger, 0..1. */
  threat: number;
  /** Learned reward, 0..1. */
  reward: number;
  /** Associability: surprise keeps a cue worth learning about. */
  alpha: number;
  /** Learned safety per context. Fear is not erased, it is held down here. */
  safe: Record<string, { v: number; at: number }>;
  /** The life event or message that taught most of this. */
  from?: string;
  fromSize: number;
}

export interface MindState {
  assoc: Record<string, Association>;
  /** Value of each response per cue, -1..1, and how often it was tried. */
  policy: Record<string, Partial<Record<Response, { q: number; n: number }>>>;
  beliefs: Record<Belief, { p: number; n: number }>;
  /** 0..1 fast arousal, slow stress, tiredness of self-control. */
  arousal: number;
  stress: number;
  spent: number;
  /** -1..1 */
  mood: number;
  /** Counts experiences; the clock forgetting runs on. */
  t: number;
  /** Needs, people, self-image and unfinished business. Absent while the life is still being lived. */
  inner?: Inner;
}

/** What one message held, for one character. Small enough to keep for every message. */
export interface Percept {
  /** Hash of the text this was read from. */
  h: string;
  /** Cue id to strength, 0..1. */
  c: Record<string, number>;
  /** For the character's own messages: what they did. */
  d?: Response;
  /** Read from wording alone. A better reading replaces it. */
  rough?: true;
}

export type Feeling = 'fear' | 'anger' | 'shame' | 'hurt' | 'grief' | 'warmth' | 'desire' | 'pride' | 'guilt' | 'relief' | 'curiosity' | 'unease' | 'calm';

export interface Reaction {
  feeling: Feeling;
  /** 0..1 */
  threat: number;
  reward: number;
  arousal: number;
  /** 0..1, how much of it they believe they can handle. */
  coping: number;
  /** The first thing the body wants. */
  impulse: Response;
  /** What they actually do, once whatever self-control is left has had its say. */
  act: Response;
  heldBack: boolean;
  /** Probability of each response, highest first. */
  odds: [Response, number][];
  /** The cue that mattered most, and the past that made it matter. */
  cue?: string;
  because?: string;
  /** What was on their mind, loudest first. Only this touched the decision. */
  stage: OnStage[];
  /** A resolution that should have come to mind and did not. */
  forgot?: Plan;
  /** What they would have bet on themselves doing. */
  expects?: { act: Response; sure: number };
}
