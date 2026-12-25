/**
 * The living world: what exists, and what is going on, when nobody is talking.
 *
 * ## Fate and will are different authors
 *
 * Two background passes write this state, and neither sees the whole picture:
 *
 *   WILL  reads the scene and decides what each person wants and does next. It
 *         is never told what the user has destined for them.
 *   FATE  knows the user's destinies and the hidden truth of every open thread,
 *         and may only arrange *circumstance*: timing, weather, news, strangers.
 *         It has no field in which to write a character's choice.
 *
 * A reply prompt sees neither author, only `composeWorldContext`: what this one
 * speaker has lived, wants and could know.
 *
 * ## State is a fold, so history can be rewritten
 *
 * Swipes, edits, deletions and fork restores rewrite the transcript. Each pass
 * is therefore stored as a patch anchored to the message it read up to, in a
 * tree (`parentId`). The world "now" is the fold of the chain ending at the
 * latest tick whose anchor is still in the transcript (`fold.ts`). Rewinding the
 * story rewinds the world, and every timeline fork keeps its own.
 */

/** The person the human is playing. */
export const PLAYER_ID = 'you';
export const castId = (characterId: string) => `cast:${characterId}`;
export const characterIdOf = (personId: string) => (personId.startsWith('cast:') ? personId.slice(5) : null);

export interface WorldPerson {
  id: string;
  name: string;
  /** What they are to this world: "night porter", "Maya's estranged brother". */
  role: string;
  look?: string;
  /** How they talk, for people who have no character card. */
  voice?: string;
  /** What they are after right now, in their own terms. Written by WILL. */
  want?: string;
  because?: string;
  /** The line they will not cross at the moment. */
  wont?: string;
  doing?: string;
  where?: string;
  /** Known only to them. Never leaves their own prompt. */
  secret?: string;
  /** The player has actually met them. */
  met?: boolean;
  /** Times they have been in a scene with the player. */
  appearances: number;
  lastSeen?: number;
}

export interface WorldEvent {
  id: string;
  /** World-clock minute it happened. */
  at: number;
  what: string;
  where?: string;
  /** Everyone who knows it happened: doers, witnesses, and anyone told since. */
  knownBy: string[];
  /** What brought it about: an event, thread, plant or message id. */
  cause?: string;
  /** 1 colour, 2 matters, 3 changes things. */
  weight: 1 | 2 | 3;
  /** The player did or chose this, so it can come back to them. */
  byPlayer?: boolean;
  /** Played out in the transcript, so speakers who were there already have it from the page. */
  onstage?: boolean;
  /** Something has already come of it, so it is not owed anything more. */
  answered?: boolean;
}

/** Something under way with its own momentum: a progress clock with a hidden truth. */
export interface WorldThread {
  id: string;
  title: string;
  /** Fixed when the thread is born, so the mystery has an answer before it has clues. */
  truth: string;
  involved: string[];
  filled: number;
  size: number;
  status: 'open' | 'landed' | 'closed';
  /** Last thing that visibly moved. */
  note?: string;
}

/** A detail set down now so that something later is not a coincidence. */
export interface WorldPlant {
  id: string;
  text: string;
  /** Message count of the story when it was planted. */
  plantedAt: number;
  paid?: boolean;
  /** The destiny it quietly serves, if any. FATE's bookkeeping, never prompted to a speaker. */
  fateId?: string;
}

export type CueKind = 'arrival' | 'news' | 'incident' | 'consequence' | 'detail' | 'opening';

/** Something ready to reach the scene. */
export interface WorldCue {
  id: string;
  kind: CueKind;
  /** The circumstance itself, as plain fact. Never anybody's choice. */
  what: string;
  /** Walk-on who carries it, if one does. */
  personId?: string;
  weight: 1 | 2 | 3;
  cause?: string;
  /** `beat` becomes its own message; `ambient` is something speakers can notice. */
  delivery: 'beat' | 'ambient';
  /** Story message count when it was made. Cues go stale; see `CUE_TTL`. */
  madeAt: number;
}

export type RollKind = 'quiet' | 'detail' | 'consequence' | 'return' | 'thread' | 'payoff' | 'stranger' | 'fate';

export interface WorldPulse {
  /** Passes in a row that called the moment closed. */
  shut?: number;
  /** 0..10, how charged the scene is right now. */
  tension: number;
  /** False in the middle of something an interruption would ruin. */
  open: boolean;
  /** Passes since anything last happened. */
  lull: number;
  /** Passes of enforced calm still to come after something big. */
  rest: number;
  lastRoll?: RollKind;
  /** Story message count when a brand-new person last appeared. */
  lastStrangerAt?: number;
}

/** How far a destiny has come, as observed. Moves one step at a time. */
export type FateStage = 0 | 1 | 2 | 3 | 4;

export interface FateProgress {
  stage: FateStage;
  /** Story message count at the last move, for pacing. */
  movedAt: number;
  /** Ways the world tried that a character turned down. */
  resisted: string[];
  /** Story message count when the world last arranged something for it. */
  triedAt?: number;
  /** Event id, or the exact line of the story, that justified the current stage. */
  evidence?: string;
}

export interface WorldState {
  /** Minutes since 00:00 on day 1. */
  clock: number;
  place: string;
  /** People in the scene with the player, player excluded. */
  present: string[];
  people: Record<string, WorldPerson>;
  events: WorldEvent[];
  threads: WorldThread[];
  plants: WorldPlant[];
  cues: WorldCue[];
  fates: Record<string, FateProgress>;
  pulse: WorldPulse;
  /** Monotonic id counter, folded like everything else. */
  seq: number;
}

/** Everything one pass changed. Upserts by id; nothing is edited in place. */
export interface WorldPatch {
  minutes?: number;
  place?: string;
  present?: string[];
  people?: (Partial<WorldPerson> & { id: string })[];
  events?: WorldEvent[];
  learned?: { eventId: string; who: string[] }[];
  /** Events that have now had their consequence. */
  answered?: string[];
  threads?: (Partial<WorldThread> & { id: string })[];
  plants?: (Partial<WorldPlant> & { id: string })[];
  cues?: WorldCue[];
  fates?: Record<string, FateProgress>;
  pulse?: WorldPulse;
  removePeople?: string[];
  /** A walk-on became a full character: every reference moves to the new id. */
  rename?: { from: string; to: string };
  removeThreads?: string[];
  seq?: number;
}

export interface WorldAnchor {
  /** Last message the pass had read. */
  messageId: string;
  /** Hash of the text it read since its parent, so a rewritten reply voids it. */
  hash: string;
  /** Ids covered by the hash. */
  window: string[];
}

export interface WorldTick {
  id: string;
  parentId: string | null;
  kind: 'pass' | 'skip' | 'edit';
  madeAt: number;
  anchor: WorldAnchor;
  patch: WorldPatch;
}

/** What the user, as god of this world, has decreed. Never shown to a character. */
export interface Destiny {
  id: string;
  text: string;
  /** How hard the world leans. `bound` never gives up; the choice is still theirs. */
  strength: 'drift' | 'pull' | 'bound';
  pace: 'slow' | 'steady' | 'soon';
  status: 'active' | 'paused' | 'fulfilled';
  createdAt: number;
}

export type WorldTempo = 'calm' | 'alive' | 'stormy';

export interface WorldFile {
  version: 1;
  chatId: string;
  createdAt: number;
  enabled: boolean;
  tempo: WorldTempo;
  /** Seeds the dice, so a pass is reproducible. */
  seed: number;
  /** The world before any message was read. */
  base: WorldState;
  ticks: WorldTick[];
  destinies: Destiny[];
  /** Last background failure, shown in the World panel. Cleared by the next success. */
  error?: { at: number; message: string };
}

/** Link from a transcript message back to the world. Lives in `ChatMessage.extra.world`. */
export interface WorldMark {
  /** The cue this message delivered. A cue is spent exactly while such a message exists. */
  cueId?: string;
  /** Walk-on who appears or speaks in it. */
  personId?: string;
}

// ---------- what the browser gets ----------

export interface WorldViewPerson {
  id: string;
  name: string;
  role: string;
  characterId?: string;
  here: boolean;
  met: boolean;
  appearances: number;
  /** Only with the curtain up. */
  doing?: string;
  where?: string;
  want?: string;
  secret?: string;
}

export interface WorldView {
  exists: boolean;
  enabled: boolean;
  tempo: WorldTempo;
  /** "Day 3, evening" */
  when: string;
  time: string;
  place: string;
  people: WorldViewPerson[];
  /** What the player knows has happened, newest first. With the curtain up: everything. */
  events: { id: string; when: string; what: string; hidden: boolean; because?: string }[];
  /** Curtain up only; otherwise just how many are open. */
  threads: { id: string; title: string; truth?: string; filled: number; size: number; status: WorldThread['status'] }[];
  openThreads: number;
  destinies: (Destiny & { stage: FateStage; stageLabel: string; resisted: string[] })[];
  working: boolean;
  curtain: boolean;
  error?: string;
}
