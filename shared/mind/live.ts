/**
 * The mind in this story: the grown adult, plus everything the transcript has
 * put them through since. Nothing but percepts is stored, so a swipe, an edit or
 * a fork changes who they have become simply by changing what was read.
 */
import { hashText } from '../world/fold';
import { nightsIn } from '../world/clock';
import { feel, reckon, type Outside, type Part, worthOf } from './inner';
import type { ChatMessage } from '../types';
import { noticeLocally } from './cues';
import { goodOf, grow, harmOf, learn, outcomeOf, react, rest, settle } from './engine';
import type { Experience, MindState, Nature, Percept, Reaction } from './types';

export type Percepts = Record<string, Percept>;

/** How much of the story is relived each turn. Older chapters live on in memory and in the card's own life. */
const REACH = 1200;

export const perceptHash = (text: string) => hashText(text);
const readable = (messages: ChatMessage[]) => messages.filter((m) => !m.hiddenFromPrompt && !!m.text?.trim());
export const isOwn = (m: ChatMessage, characterId: string, name: string) =>
  m.speaker.characterId === characterId || (m.speaker.type === 'character' && m.speaker.displayName === name);

/** What a message held, as stored if it still reads the same, else from its words. */
export function perceptOf(m: ChatMessage, percepts: Percepts, own: boolean, name: string): Percept {
  const h = perceptHash(m.text);
  const had = percepts[m.id];
  if (had?.h === h) return had;
  if (own) return { h, c: {}, rough: true };
  const c = noticeLocally(m.text);
  // Between other people in a crowded scene, most of it is not about them.
  if (m.speaker.type === 'character' && m.controlledBy !== 'human' && !m.text.toLowerCase().includes(name.toLowerCase().split(/\s+/)[0])) for (const k of Object.keys(c)) c[k] *= 0.5;
  return { h, c, rough: true };
}

const toCues = (p: Percept) => Object.entries(p.c).map(([id, strength]) => ({ id, strength }));

/** Repeatable chance: the same moment read twice is the same moment. */
const rollFor = (id: string, characterId: string) => (parseInt(hashText(`${id}:${characterId}`), 36) % 9973) / 9973;

export interface Living {
  state: MindState;
  /** What the newest thing said or done to them does to them now. Null when they spoke last, or nothing has been said. */
  now: Reaction | null;
  /** The message `now` answers. */
  at?: string;
  /** That message was only matched by its words, so what it is should be left to whoever reads it properly. */
  rough?: boolean;
}

const adults = new WeakMap<Nature, MindState>();
/** The grown adult. The same nature always grows the same person, so the work is done once. */
/** `off` takes parts out of a nature that has not been grown yet. For tests of what each part is for. */
export function adultOf(nature: Nature, off?: Part[]): MindState {
  let a = adults.get(nature);
  if (!a) { a = grow(nature); if (off) a.inner!.off = off; adults.set(nature, a); }
  return structuredClone(a);
}

/** Narration tells what happens. It is nobody to trust or resent. */
export const isSomebody = (m: ChatMessage) => m.speaker.type !== 'narrator' && m.speaker.type !== 'system';
export const keyOf = (m: ChatMessage) => m.speaker.characterId ?? m.speaker.displayName.toLowerCase();

export function liveThrough(nature: Nature, messages: ChatMessage[], percepts: Percepts, who: { id: string; name: string }, outside?: Outside): Living {
  const state = adultOf(nature);
  let open: { x: Experience; r: Reaction; id: string; from: string; rough?: boolean } | null = null;
  let answered = false;
  const told = readable(messages).slice(-REACH);
  const last = told.at(-1)?.id;
  for (const m of told) {
    const own = isOwn(m, who.id, who.name);
    const p = perceptOf(m, percepts, own, who.name);
    if (own) {
      // What they really did on the page is what they learn from, whatever the odds said.
      if (open && !answered) { open.x.did = p.d ?? open.r.act; answered = true; }
      continue;
    }
    const cues = toCues(p);
    const context = keyOf(m);
    const from = isSomebody(m) ? context : '';
    if (open) {
      if (answered) open.x.outcome = outcomeOf(open.x.cues, cues);
      learn(state, nature, open.x, { source: open.id });
      reckon(state, nature, { cues: open.x.cues, who: open.from, did: open.x.did, harm: harmOf(open.x.cues), id: open.id }, open.r,
        { cues, value: worthOf(cues), from }, open.x.outcome ?? 0);
    }
    const nights = nightsIn(m.text);
    if (nights) rest(state, nights, nature);
    // Memory, goals and body are only known as they are today, so they colour today's moment and no other.
    const today = m.id === last ? outside : undefined;
    const r = react(state, nature, { cues, context, roll: rollFor(m.id, who.id), outside: today });
    settle(state, r, harmOf(cues), goodOf(cues));
    feel(state, cues, r);
    open = { x: { cues, context }, r, id: m.id, from, rough: p.rough };
    answered = false;
  }
  return { state, now: open && !answered ? open.r : null, at: open?.id, rough: open?.rough };
}
