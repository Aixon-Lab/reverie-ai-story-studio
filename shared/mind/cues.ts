/**
 * The kinds of moment a mind can recognise.
 *
 * Each says what it means to a body that has learned nothing (`threat`, `good`),
 * what it resembles (`f`), and how to notice it. Resemblance is what lets a fear
 * learned from a father's shout wake up at a stranger's: cues that share features
 * share what was learned, in proportion.
 */
interface Features { body?: number; power?: number; social?: number; loss?: number; close?: number; moral?: number; trapped?: number; loud?: number; new?: number }
export interface Cue {
  id: string;
  /** Read by the decision model as a yes/no question about the moment, and shown in the Mind page. */
  what: string;
  threat: number;
  good: number;
  f: Features;
  /** The harm itself rather than a sign of it. A shout that no blow follows teaches safety; a blow never does. */
  hurts?: boolean;
}

const cue = (id: string, what: string, threat: number, good: number, f: Features): Cue => ({ id, what, threat, good, f });

export const CUES: Cue[] = [
  // danger to the body
  cue('struck', 'being hit, shoved or physically hurt', 0.9, 0, { body: 1, power: 0.7, loud: 0.3 }),
  cue('weapon', 'a weapon being shown or used against them', 0.95, 0, { body: 1, power: 0.8 }),
  cue('threatened', 'being threatened with harm', 0.75, 0, { body: 0.7, power: 0.9, social: 0.3 }),
  cue('raised_voice', 'somebody shouting or raising their voice', 0.4, 0, { loud: 1, power: 0.7, social: 0.4, body: 0.3 }),
  cue('cornered', 'being physically cornered, blocked in or crowded', 0.55, 0, { trapped: 1, body: 0.7, power: 0.7 }),
  cue('restrained', 'being held, grabbed, tied or locked in', 0.7, 0, { trapped: 1, body: 0.9, power: 0.8 }),
  cue('touched', 'being touched without having invited it', 0.3, 0.05, { body: 0.7, close: 0.5, power: 0.3 }),
  cue('injury', 'blood, injury or somebody in physical pain', 0.45, 0, { body: 0.8, loss: 0.3 }),
  cue('pursued', 'being chased, hunted or followed', 0.75, 0, { body: 0.9, trapped: 0.5 }),
  cue('outmatched', 'facing somebody clearly stronger, armed or in greater numbers', 0.3, 0, { body: 0.7, power: 1 }),
  cue('has_upper_hand', 'having the upper hand over whoever is opposing them', 0, 0.1, { power: 0.6 }),
  cue('dark_alone', 'being alone in the dark or somewhere unsafe', 0.35, 0, { trapped: 0.4, loss: 0.3, new: 0.3 }),
  // danger to standing
  cue('humiliated', 'being mocked, shamed or made small in front of others', 0.65, 0, { social: 1, power: 0.7, moral: 0.3 }),
  cue('criticised', 'being criticised or told they did it wrong', 0.35, 0, { social: 0.8, power: 0.4, moral: 0.4 }),
  cue('accused', 'being blamed or accused', 0.45, 0, { social: 0.8, moral: 0.8, power: 0.4 }),
  cue('ordered', 'being given an order or told what to do', 0.25, 0, { power: 1, social: 0.4 }),
  cue('controlled', 'somebody deciding for them, checking on them or limiting them', 0.45, 0, { power: 1, trapped: 0.6, close: 0.3 }),
  cue('dismissed', 'being ignored, interrupted or not taken seriously', 0.35, 0, { social: 0.8, loss: 0.3 }),
  cue('teased', 'being teased lightly', 0.12, 0.2, { social: 0.7, close: 0.4 }),
  cue('watched', 'being stared at, watched or judged', 0.25, 0, { social: 0.8 }),
  cue('authority', 'somebody with power over them: police, a boss, a parent, a lord', 0.25, 0, { power: 0.9, social: 0.5 }),
  cue('rival', 'somebody competing for a person or place they want', 0.35, 0.05, { social: 0.7, loss: 0.5, close: 0.4 }),
  // danger to the bond
  cue('rejected', 'being turned down or pushed away', 0.55, 0, { close: 0.8, loss: 0.7, social: 0.6 }),
  cue('abandoned', 'somebody leaving them or about to', 0.55, 0, { loss: 1, close: 0.8 }),
  cue('betrayed', 'finding out somebody they trusted lied, cheated or told', 0.75, 0, { close: 0.9, moral: 0.8, loss: 0.7 }),
  cue('death', 'a death, or talk of somebody dead', 0.4, 0, { loss: 1, close: 0.4 }),
  cue('failure', 'having failed or lost something that mattered', 0.45, 0, { loss: 0.8, moral: 0.3, social: 0.3 }),
  cue('money_fear', 'not having enough: debt, hunger, losing a home', 0.4, 0, { loss: 0.7, trapped: 0.4 }),
  // good things
  cue('praised', 'being praised, admired or thanked', 0, 0.45, { social: 0.8 }),
  cue('comforted', 'being comforted or reassured', 0, 0.6, { close: 0.9 }),
  cue('held', 'being held or touched with affection', 0, 0.6, { close: 1, body: 0.6 }),
  cue('helped', 'somebody helping them without being asked', 0, 0.45, { close: 0.5, social: 0.4 }),
  cue('trusted', 'being trusted with a secret or something that matters', 0.05, 0.45, { close: 0.8, moral: 0.4 }),
  cue('asked_open', 'being asked about their feelings or past', 0.2, 0.1, { close: 0.8, social: 0.3 }),
  cue('apology', 'somebody apologising to them', 0, 0.35, { close: 0.6, moral: 0.7 }),
  cue('loved', 'being told they are loved or wanted', 0.1, 0.7, { close: 1 }),
  cue('desire', 'mutual attraction or flirting', 0.1, 0.45, { close: 0.8, body: 0.3, new: 0.3 }),
  cue('included', 'being welcomed or made part of something', 0, 0.45, { social: 0.9, close: 0.4 }),
  cue('won', 'succeeding or getting what they wanted', 0, 0.55, { social: 0.4, new: 0.2 }),
  cue('play', 'joking, play or shared laughter', 0, 0.4, { social: 0.7, close: 0.4, new: 0.3 }),
  // calls to act
  cue('other_hurt', 'somebody else being hurt or in need', 0.3, 0, { moral: 0.9, body: 0.4, close: 0.3 }),
  cue('injustice', 'something plainly unfair or cruel being done', 0.3, 0, { moral: 1, power: 0.6 }),
  cue('own_wrong', 'being faced with harm they themselves did', 0.45, 0, { moral: 1, close: 0.4, social: 0.4 }),
  cue('challenged', 'a dare, contest or problem to solve', 0.15, 0.3, { power: 0.4, new: 0.6, social: 0.3 }),
  cue('novel', 'something new, strange or fascinating', 0.12, 0.3, { new: 1 }),
  cue('tempted', 'being offered something they want and should not take', 0.1, 0.4, { moral: 0.6, new: 0.4 }),
  cue('relied_on', 'being needed or made responsible', 0.15, 0.3, { social: 0.5, moral: 0.6, close: 0.3 }),
  cue('drunk', 'somebody drunk or out of control', 0.35, 0, { loud: 0.6, body: 0.5, power: 0.4 }),
];

const HURTS = new Set(['struck', 'restrained', 'humiliated', 'criticised', 'rejected', 'abandoned', 'betrayed', 'failure', 'dismissed', 'controlled', 'death']);
for (const c of CUES) c.hurts = HURTS.has(c.id);

export const CUE_BY_ID: Record<string, Cue> = Object.fromEntries(CUES.map((c) => [c.id, c]));

const KEYS: (keyof Features)[] = ['body', 'power', 'social', 'loss', 'close', 'moral', 'trapped', 'loud', 'new'];
/** Precomputed cosine resemblance, sharpened so that only real likeness carries over. */
const LIKENESS: Record<string, Record<string, number>> = {};
for (const a of CUES) {
  const row: Record<string, number> = LIKENESS[a.id] = {};
  for (const b of CUES) {
    let dot = 0; let na = 0; let nb = 0;
    for (const k of KEYS) { const x = a.f[k] ?? 0; const y = b.f[k] ?? 0; dot += x * y; na += x * x; nb += y * y; }
    const s = Math.pow(dot / Math.sqrt(na * nb), 4);
    // Safety and danger are different lessons however alike they feel: a hug is not a grip.
    const opposed = (a.good > a.threat) !== (b.good > b.threat);
    row[b.id] = a === b ? 1 : opposed ? 0 : s < 0.25 ? 0 : s * 0.8;
  }
}
export const likeness = (a: string, b: string) => LIKENESS[a]?.[b] ?? 0;

/** Free recognition from words alone, when no decision model is to hand. */
export { noticeLocally } from './notice';
