/**
 * The mind at work. Where models are used, and nowhere else:
 *
 *   the life      one call per character, ever, on the helper model
 *   reading       one decision-model call per new message, if the user has that on;
 *                 otherwise the words are matched locally, for free
 *   correction    rides on the memory pass that already runs (`readMoments`)
 *
 * Feeling, learning, habit, impulse and restraint are arithmetic (shared/mind).
 */
import { composeMind, temperLine } from '../../shared/mind/compose';
import { cardText, chipPrompt, readNature, roughNature } from '../../shared/mind/chip';
import { CUE_BY_ID, CUES } from '../../shared/mind/cues';
import { isOwn, isSomebody, keyOf as personKey, liveThrough, perceptHash, perceptOf, type Living, type Percepts } from '../../shared/mind/live';
import { RESPONSES, type MindState, type Nature, type Percept, type Response } from '../../shared/mind/types';
import type { AppSettings, CharacterCard, ChatMessage } from '../../shared/types';
import type { BrainState } from '../../shared/brain/types';
import type { Outside } from '../../shared/mind/inner';
import { loadBrainIfExists } from '../brain/store';
import { hashText } from '../../shared/world/fold';
import { parseModelJson } from '../lib/parseModelJson';
import { runWithPurpose } from '../lib/sessionLog';
import { requestDecision, type DecisionQuestion } from '../providers/decisions';
import { utilityConnection } from '../providers/router';
import { generateOnce } from '../providers/text';
import { addPercepts, loadLife, loadPercepts, saveLife } from './store';

const visible = (messages: ChatMessage[]) => messages.filter((m) => !m.hiddenFromPrompt && !!m.text?.trim());

// ---------- the life ----------

const keyOf = (card: CharacterCard) => hashText(cardText(card));
const rough = new Map<string, Nature>();
const forming = new Map<string, Promise<Nature | null>>();
export const isForming = (card: CharacterCard) => forming.has(`${card.id}:${keyOf(card)}`);
/** A model that cannot do it should not be asked again after every message. */
const notBefore = new Map<string, number>();

/** Who this character was before the story: the written life, or a guess from the card's wording until there is one. */
export async function natureOf(card: CharacterCard): Promise<{ nature: Nature; formed: boolean }> {
  const key = keyOf(card);
  const life = await loadLife(card.id);
  if (life?.key === key) return { nature: life.nature, formed: true };
  let guess = rough.get(key);
  if (!guess) { rough.set(key, guess = roughNature(card)); if (rough.size > 200) rough.delete(rough.keys().next().value!); }
  return { nature: guess, formed: false };
}

export function formLife(settings: AppSettings, card: CharacterCard, opts: { force?: boolean } = {}): Promise<Nature | null> {
  const key = keyOf(card);
  const slot = `${card.id}:${key}`;
  const running = forming.get(slot);
  if (running) return running;
  const run = (async () => {
    const had = await loadLife(card.id);
    if (had?.key === key && !opts.force) return had.nature;
    if (!opts.force && (notBefore.get(slot) ?? 0) > Date.now()) return null;
    const p = chipPrompt(card);
    try {
      const raw = await runWithPurpose('mind.life', () => generateOnce(utilityConnection(settings), p.system, p.user, {
        maxTokens: 3000, temperature: 0.6, jsonMode: true, timeoutMs: 90_000,
      }));
      const nature = readNature(parseModelJson(raw, 'Life'));
      if (!nature) throw new Error('no usable life');
      await saveLife(card.id, { version: 1, key, nature });
      return nature;
    } catch (err: any) {
      notBefore.set(slot, Date.now() + 10 * 60_000);
      console.error(`[mind] ${card.name}: the life could not be written, using the card's wording for now (${err?.message ?? 'unknown'})`);
      return null;
    }
  })().finally(() => forming.delete(slot));
  forming.set(slot, run);
  return run;
}

// ---------- reading a message ----------

/** Below this the decision model is saying no. */
const SEEN = 0.4;

function questions(name: string, own: boolean, incoming: boolean): Record<string, DecisionQuestion> {
  const out: Record<string, DecisionQuestion> = {};
  if (incoming) for (const c of CUES) {
    out[c.id] = { type: 'noul', instructions: `In "latest", does ${name} face this now: ${c.what}?` };
  }
  if (own) out.did = {
    type: 'choice', instructions: `What did ${name} mainly do in "reply" in answer to what came before it? Judge the behaviour, not the feeling.`,
    criteria: {
      attack: 'Hit out physically or said something meant to wound.', assert: 'Stood their ground openly, refused or objected.', control: 'Took charge, gave orders or managed the other person.',
      escape: 'Left or tried to get away.', freeze: 'Went still or silent, could not answer.', appease: 'Gave in, apologised or placated.', mask: 'Hid what they felt and carried on.',
      withdraw: 'Went cold or shut the other person out.', deflect: 'Joked, teased or changed the subject.', reach_out: 'Asked for help or comfort.', protect: 'Stepped in for somebody else.',
      open_up: 'Answered honestly, accepted warmth or showed what they feel.', solve: 'Got practical and dealt with a problem.',
    } satisfies Record<Response, string>,
  };
  return out;
}

/** Read what is new. Costs nothing on a swipe, a retry or a message already read. */
async function readLatest(settings: AppSettings, chatId: string, card: CharacterCard, history: ChatMessage[], known: Percepts, signal?: AbortSignal): Promise<Percepts> {
  const all = visible(history);
  const last = all.at(-1);
  const careful = (m: ChatMessage | undefined) => !!m && known[m.id]?.h === perceptHash(m.text) && !known[m.id].rough;
  const fresh: Percepts = {};
  // Free readings for anything new since last time, so the next turn need not repeat them.
  for (const m of all.slice(-60)) {
    if (known[m.id]?.h === perceptHash(m.text)) continue;
    const own = isOwn(m, card.id, card.name);
    if (!own) fresh[m.id] = perceptOf(m, known, own, card.name);
  }
  if (last && settings.decisionsEnabled === true) {
    const incoming = !isOwn(last, card.id, card.name) && !careful(last) ? last : undefined;
    const lastOwn = [...all].reverse().find((m) => isOwn(m, card.id, card.name));
    const own = lastOwn && !careful(lastOwn) ? lastOwn : undefined;
    if (incoming || own) {
      const line = (m: ChatMessage) => `${m.speaker.displayName}: ${m.text.replace(/\s+/g, ' ').slice(0, 1200)}`;
      const at = own ? all.indexOf(own) : -1;
      const result = await requestDecision(settings, {
        state: {
          person: card.name,
          ...(incoming ? { rule: `Yes only if it is really happening to ${card.name} in "latest". Something merely mentioned, remembered, joked about or happening to somebody else is no, unless the question asks about somebody else.` } : {}),
          before: all.slice(-4, -1).map(line),
          ...(incoming ? { latest: line(incoming) } : {}),
          ...(own ? { reply: line(own), replyTo: at > 0 ? line(all[at - 1]) : '' } : {}),
        },
        questions: questions(card.name, !!own, !!incoming),
      }, { signal }).catch(() => null);
      if (result) {
        if (incoming) {
          const c: Percept['c'] = {};
          for (const [id, a] of Object.entries(result.answers)) if (a.type === 'noul' && a.noul >= SEEN && CUE_BY_ID[id]) c[id] = Math.round(a.noul * 100) / 100;
          fresh[incoming.id] = { h: perceptHash(incoming.text), c };
        }
        const did = result.answers.did;
        if (own && did?.type === 'choice') fresh[own.id] = { h: perceptHash(own.text), c: {}, d: did.choice as Response };
      }
    }
  }
  return fresh;
}

// ---------- a turn ----------

export interface TurnMind extends Living { nature: Nature; formed: boolean; text: string }

export const quote = (history: ChatMessage[]) => (id: string): string | undefined => {
  const m = history.find((x) => x.id === id);
  if (!m) return undefined;
  const t = m.text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
  return `what ${isSomebody(m) ? `${m.speaker.displayName} did` : 'happened'} earlier ("${t.length > 150 ? `${t.slice(0, 150)}…` : t}")`;
};

/** Whoever they are answering. */
export const facing = (card: CharacterCard, history: ChatMessage[]) => {
  const m = [...visible(history)].reverse().find((x) => !isOwn(x, card.id, card.name));
  return m && isSomebody(m) ? { key: personKey(m), name: m.speaker.displayName } : undefined;
};

const within = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);

/** What memory, purpose and body bring to this moment. One person, not two systems. */
export function outsideOf(brain: BrainState | null, who?: { key: string; name: string }): Outside | undefined {
  if (!brain) return undefined;
  const name = who?.name.toLowerCase();
  const r = who && (brain.people[who.key] ?? Object.values(brain.people).find((p) => p.displayName?.toLowerCase() === name));
  const body = brain.psyche?.body;
  const aim = brain.intention;
  return {
    mood: within(brain.mood?.valence ?? 0, -1, 1),
    strength: body ? within(0.35 + body.energy - 0.4 * body.sleepDebt - 0.4 * body.pain, 0, 1) : 1,
    goal: aim && aim.ttl > 0 ? { kind: aim.kind, text: aim.text, urgency: within(aim.urgency, 0, 1) } : undefined,
    // Knowing somebody is what makes an opinion of them weigh.
    bond: r && r.interactions > 0 ? within((0.5 * r.trust + 0.5 * r.affection - 0.4 * r.resentment - 0.3 * r.fear) * (0.4 + 0.6 * within(r.familiarity, 0, 1)), -1, 1) : 0,
  };
}

const wake = (card: CharacterCard, nature: Nature, formed: boolean, history: ChatMessage[], percepts: Percepts, brain: BrainState | null): TurnMind => {
  const who = facing(card, history);
  const outside = outsideOf(brain, who);
  const living = liveThrough(nature, history, percepts, { id: card.id, name: card.name }, outside);
  const said = quote(history);
  // A person guessed from a few words of a card is not worth telling anybody about.
  return { ...living, nature, formed, text: !formed ? '' : composeMind({ name: card.name, who, nature, state: living.state, now: living.now, rough: living.rough, outside, said }) };
};

/** Everything the memory system knows, or null. A character with no memories yet is still a person. */
const olderSelf = (chatId: string, card: CharacterCard) => loadBrainIfExists(chatId, card.id).catch(() => null);

/** What the newest message does to this person. Null rather than an error: no reply waits on it. */
export async function mindForTurn(settings: AppSettings, chatId: string, card: CharacterCard, history: ChatMessage[], signal?: AbortSignal): Promise<TurnMind | null> {
  const [{ nature, formed }, file, brain] = await Promise.all([natureOf(card), loadPercepts(chatId), olderSelf(chatId, card)]);
  const known = file.people[card.id] ?? {};
  const fresh = await readLatest(settings, chatId, card, history, known, signal);
  if (Object.keys(fresh).length) void addPercepts(chatId, card.id, fresh).catch((err) => console.error('[mind] reading not kept:', err?.message));
  return wake(card, nature, formed, history, { ...known, ...fresh }, brain);
}

/** The mind as it stands, without reading anything new. */
export async function mindNow(chatId: string, card: CharacterCard, history: ChatMessage[]): Promise<TurnMind> {
  const [{ nature, formed }, file, brain] = await Promise.all([natureOf(card), loadPercepts(chatId), olderSelf(chatId, card)]);
  return wake(card, nature, formed, history, file.people[card.id] ?? {}, brain);
}

export async function temperOf(chatId: string, card: CharacterCard, history: ChatMessage[]): Promise<string | undefined> {
  const m = await mindNow(chatId, card, history).catch(() => null);
  return m?.formed ? temperLine(m.nature, m.state) : undefined;
}

/** After a turn: give anybody who has no past yet the one their card implies. */
export async function growMinds(settings: AppSettings, cards: CharacterCard[]): Promise<void> {
  if (settings.brain?.enabled === false) return;
  for (const card of cards) await formLife(settings, card);
}

// ---------- correction from the memory pass ----------

/** Asked of the model that is already reading these messages for memory. */
export const momentsAsk = (name: string): string => [
  `MOMENTS: also return "moments", one entry per message that did something to ${name} or that ${name} sent.`,
  `For a message by anybody else or the narration: {"id":"source ID","c":["ids of what ${name} personally faced in it, usually 0 to 2"]}. Use [] when it was only talk. Ids: ${CUES.map((c) => c.id).join(' ')}.`,
  `For a message by ${name}: {"id":"source ID","d":"the one that best names what ${name} did"}. One of: ${RESPONSES.join(' ')}.`,
].join('\n');

export function readMoments(raw: unknown, messages: ChatMessage[], card: Pick<CharacterCard, 'id' | 'name'>): Percepts {
  const out: Percepts = {};
  if (!Array.isArray(raw)) return out;
  const byId = new Map(messages.map((m) => [m.id, m]));
  for (const x of raw.slice(0, 400)) {
    const m = byId.get(x?.id);
    if (!m?.text) continue;
    const h = perceptHash(m.text);
    if (isOwn(m, card.id, card.name)) {
      if (RESPONSES.includes(x.d)) out[m.id] = { h, c: {}, d: x.d };
    } else if (Array.isArray(x.c)) {
      out[m.id] = { h, c: Object.fromEntries(x.c.filter((id: unknown) => typeof id === 'string' && CUE_BY_ID[id]).slice(0, 4).map((id: string) => [id, 0.85])) };
    }
  }
  return out;
}

export type { MindState };
