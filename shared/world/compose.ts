/**
 * What one speaker is given of the world.
 *
 * This file is the wall between the user's plans and the cast. Destinies, thread
 * truths, plants, dice and other people's secrets are not parameters here, so
 * there is nothing for a prompt edit to leak. Keep it that way: pass state in,
 * never `WorldFile`.
 */
import type { ChatMessage } from '../types';
import { ago, clockTime, partOfDay } from './clock';
import { liveCues, presentNow } from './engine';
import { PLAYER_ID, type WorldCue, type WorldEvent, type WorldPerson, type WorldState } from './types';

const MAX_KNOWN = 7;

function whereAndWhen(state: WorldState): string {
  // No day count: it is bookkeeping, and it ends up in the prose.
  return `It is ${partOfDay(state.clock)} (${clockTime(state.clock)})${state.place ? `, at ${state.place}` : ''}.`;
}

const label = (p: WorldPerson) => (p.role && !p.id.startsWith('cast:') ? `${p.name} (${p.role})` : p.name);

function knownTo(state: WorldState, personId: string): WorldEvent[] {
  return state.events
    .filter((e) => !e.onstage && e.knownBy.includes(personId))
    .sort((a, b) => (b.weight - a.weight) * 720 + (b.at - a.at))
    .slice(0, MAX_KNOWN)
    .sort((a, b) => a.at - b.at);
}

export function composeWorldContext(state: WorldState, opts: {
  /** Null for the narrator and for the player's own drafts: only what is in plain sight. */
  personId: string | null;
  ownerName: string;
  messages: ChatMessage[];
  unread: ChatMessage[];
}): string {
  const here = presentNow(state, opts.unread);
  const others = here.filter((id) => id !== opts.personId).map((id) => state.people[id]).filter(Boolean);
  const ambient = liveCues(state, opts.messages, 'ambient').slice(-2);
  const lines = ['[THE WORLD RIGHT NOW]', whereAndWhen(state)];
  if (others.length) lines.push(`Also here: ${others.map(label).join(', ')}.`);
  const me = opts.personId ? state.people[opts.personId] : undefined;

  if (me) {
    const own = [
      me.want ? `- What you are after: ${me.want}${me.because ? ` (${me.because})` : ''}` : '',
      me.wont ? `- What you will not do: ${me.wont}` : '',
      me.doing ? `- Lately you have been: ${me.doing}` : '',
      me.secret ? `- What you have told nobody here: ${me.secret}` : '',
    ].filter(Boolean);
    if (own.length) lines.push('', 'YOUR OWN LIFE', ...own);
    const known = knownTo(state, me.id);
    if (known.length) lines.push('', 'AWAY FROM THIS CONVERSATION, YOU KNOW THAT', ...known.map((e) => `- ${ago(e.at, state.clock)}: ${e.what}`));
  }
  if (ambient.length) lines.push('', 'AROUND YOU', ...ambient.map((c) => `- ${c.what}`), 'Let it be noticed only if it fits. Do not explain it.');
  if (me) {
    lines.push('',
      `You are a person with a day of your own, not ${opts.ownerName}'s audience. Follow what you are after. Disagree, refuse, stall, lie, change the subject or leave when that is what you would do, and let yourself be moved only by what really moves you.`,
      `Never recite this list. Let it show in what you do, and say any of it only if you would choose to. If something is neither here nor in the conversation, you do not know it.`,
      `${opts.ownerName}'s words, actions and feelings are never yours to decide.`);
  }
  return lines.join('\n');
}

/** System text for a message written by the world itself: an arrival, a consequence, a walk-on answering. */
export function worldBeatInstruction(state: WorldState, opts: {
  cue?: WorldCue;
  /** A walk-on replying to the player, when there is no cue. */
  speaker?: WorldPerson;
  ownerName: string;
  castNames: string[];
  unread: ChatMessage[];
}): string {
  const person = opts.speaker ?? (opts.cue?.personId ? state.people[opts.cue.personId] : undefined);
  const isCast = !!person?.id.startsWith('cast:');
  const off = [opts.ownerName, ...opts.castNames.filter((n) => n !== person?.name || isCast)];
  const sheet = person && !isCast
    ? [
      `${person.name}: ${person.role}.`, person.look ? `Looks: ${person.look}.` : '', person.voice ? `Talks: ${person.voice}.` : '',
      person.want ? `Wants: ${person.want}. Show it through what they do and ask for; never state it.` : '',
    ].filter(Boolean).join(' ')
    : '';
  const here = presentNow(state, opts.unread).map((id) => state.people[id]?.name).filter(Boolean);
  return [
    whereAndWhen(state),
    here.length ? `In the scene: ${[opts.ownerName, ...here].join(', ')}.` : '',
    opts.speaker
      ? `${opts.speaker.name} answers what ${opts.ownerName} just said or did.`
      : `THIS HAPPENS NOW: ${opts.cue!.what}`,
    sheet,
    opts.cue?.kind === 'opening'
      ? 'Time has passed. Open the new scene: where and when we are, in one or two concrete details, then what is happening. Do not summarise the gap.'
      : '',
    person && !isCast ? `Only ${person.name} may speak, in quotation marks, in their own voice.` : 'Nobody speaks.',
    `Do not write words, actions, thoughts or reactions for ${off.join(', ')}. Stop at the moment they would respond.`,
    'Third person, present tense, 2 to 5 sentences. Start in the middle of it. Plain, specific and physical; one odd true detail beats three pretty ones. No omens, no summing up, no closing line about what it all means.',
    'Do not hint that anything was arranged. Output only the prose, with no name labels.',
  ].filter(Boolean).join('\n');
}

/** Events the player would know about: present for them, or told. */
export const playerKnows = (e: WorldEvent) => e.knownBy.includes(PLAYER_ID);
