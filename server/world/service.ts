/**
 * Running the world: seeding it, letting it move, and answering what a turn needs.
 *
 * A pass runs after a reply has been delivered, while the player is reading, so
 * nobody waits for it. It is only ever triggered by the player's own activity:
 * an abandoned story makes no model calls.
 */
import { randomUUID } from 'node:crypto';
import type { AppSettings, ChatMessage } from '../../shared/types';
import { mentionsTimeJump, skipMinutes, type SkipSpan } from '../../shared/world/clock';
import {
  activeDestinies, diceFor, nextPulse, passDue, personIdFor, pickMover, readFate, readWill, rollDice, type PassContext,
} from '../../shared/world/engine';
import {
  applyPatch, compactWorld, emptyWorldState, foldWorld, hashText, highestMark, joinPatches, makeAnchor, readable, unreadMessages,
} from '../../shared/world/fold';
import {
  fatePrompt, renderScene, seedPrompt, whoseTurn, willPrompt, type CastSheet,
} from '../../shared/world/prompts';
import {
  castId, PLAYER_ID, type WorldFile, type WorldPatch, type WorldPerson, type WorldState, type WorldTick,
} from '../../shared/world/types';
import { bookToEntries } from '../../shared/codec/lorebook';
import { parseModelJson } from '../lib/parseModelJson';
import { runWithPurpose } from '../lib/sessionLog';
import { cardEssence, loadStoryContext, relationToOwner, type StoryContext } from '../phone/context';
import { temperOf } from '../mind/service';
import { utilityConnection } from '../providers/router';
import { generateOnce } from '../providers/text';
import { loadChatMeta } from '../routes/chats';
import { createWorld, loadWorld, updateWorld } from './store';

const CALL_TIMEOUT_MS = 90_000;
/** Older conversations are never enrolled behind the user's back. */
const AUTO_START_MAX_MESSAGES = 12;

/** The strong helper model: these passes are judgement and invention, not extraction. */
async function ask(settings: AppSettings, purpose: string, p: { system: string; user: string }, maxTokens: number, temperature: number): Promise<any> {
  const raw = await runWithPurpose(purpose, () => generateOnce(utilityConnection(settings), p.system, p.user, {
    maxTokens, temperature, jsonMode: true, timeoutMs: CALL_TIMEOUT_MS,
  }));
  let parsed: any;
  // The parser's own message quotes the output, which is where the hidden truths are.
  try { parsed = parseModelJson(raw, 'World'); } catch { throw new Error('The world model gave an answer that could not be read. It will try again.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The world model did not return an object.');
  return parsed;
}

const band = (v: number, words: [string, string, string, string]) => (v > 0.55 ? words[0] : v > 0.2 ? words[1] : v < -0.55 ? words[3] : v < -0.2 ? words[2] : '');

async function castSheets(ctx: StoryContext): Promise<CastSheet[]> {
  return Promise.all(ctx.cast.map(async (card) => {
    const [r, temper] = await Promise.all([relationToOwner(ctx.chatId, card, ctx.owner.name), temperOf(ctx.chatId, card, ctx.history)]);
    const feelings = r && [
      band(r.affection, ['deep affection', 'some fondness', 'some dislike', 'strong dislike']),
      band(r.trust, ['full trust', 'growing trust', 'wariness', 'deep distrust']),
      r.fear > 0.3 ? 'fear' : '', r.resentment > 0.3 ? 'resentment' : '',
    ].filter(Boolean).join(', ');
    return { id: castId(card.id), name: card.name, essence: cardEssence(card, 1200), temper, feelings: feelings ? `${feelings} toward ${ctx.owner.name}` : undefined };
  }));
}

// ---------- birth ----------

function baseFrom(raw: any, ctx: StoryContext, cast: CastSheet[]): WorldState {
  const state = emptyWorldState();
  // A world started again after a reset must not reuse ids the old one left in the transcript.
  state.seq = highestMark(ctx.history);
  const start = Number(raw?.startMinute);
  // The story opens on day 1; what came before it sits at negative times.
  state.clock = (Number.isFinite(start) ? Math.max(0, Math.min(1439, Math.round(start))) : 18 * 60);
  const str = (v: unknown, n = 280) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const objects = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  state.place = str(raw?.place, 100);
  for (const c of cast) state.people[c.id] = { id: c.id, name: c.name, role: '', met: true, appearances: 1 };
  const names = () => ({ ownerName: ctx.owner.name, people: state.people });
  const inner = (p: any): Partial<WorldPerson> => Object.fromEntries(
    ['want', 'because', 'wont', 'doing', 'where', 'secret'].map((k) => [k, str(p[k])]).filter(([, v]) => v));
  for (const p of objects(raw?.people).slice(0, 6)) {
    const name = str(p.name, 60);
    if (!name || personIdFor(name, names())) continue;
    const id = `p${++state.seq}`;
    state.people[id] = {
      id, name, role: str(p.role, 120), look: str(p.look, 200) || undefined, voice: str(p.voice, 160) || undefined,
      met: p.met === true, appearances: 0, ...inner(p),
    };
  }
  for (const p of objects(raw?.castLives)) {
    const id = personIdFor(p.name, names());
    if (id && id !== PLAYER_ID) state.people[id] = { ...state.people[id], ...inner(p) };
  }
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((n) => personIdFor(n, names())).filter((x): x is string => !!x))] : []);
  for (const e of objects(raw?.past).slice(0, 5)) {
    const what = str(e.what);
    if (!what) continue;
    const days = Math.max(0, Math.min(36500, Number(e.daysAgo) || 1));
    state.events.push({ id: `e${++state.seq}`, at: state.clock - days * 1440, what, knownBy: ids(e.knownBy), weight: Number(e.weight) >= 3 ? 3 : 2 });
  }
  state.events.sort((a, b) => a.at - b.at);
  for (const t of objects(raw?.threads).slice(0, 3)) {
    const title = str(t.title, 90);
    const truth = str(t.truth, 400);
    if (title && truth) state.threads.push({ id: `t${++state.seq}`, title, truth, involved: ids(t.involved), filled: 0, size: [4, 6, 8].includes(Number(t.size)) ? Number(t.size) : 6, status: 'open' });
  }
  const present = ids(raw?.present).filter((id) => id !== PLAYER_ID);
  state.present = present.length ? present : cast.map((c) => c.id);
  return state;
}

const births = new Map<string, Promise<WorldFile>>();

export function startWorld(chatId: string): Promise<WorldFile> {
  const running = births.get(chatId);
  if (running) return running;
  const run = (async () => {
    const existing = await loadWorld(chatId);
    if (existing) return existing;
    const [ctx, meta] = await Promise.all([loadStoryContext(chatId), loadChatMeta(chatId)]);
    const cast = await castSheets(ctx);
    const lore = ctx.cast.flatMap((c) => (c.character_book ? bookToEntries(c.character_book) : []))
      .map((e) => e.content).filter(Boolean).join('\n').slice(0, 2500);
    const raw = await ask(ctx.settings, 'world.seed', seedPrompt({
      owner: ctx.owner, cast, scenario: ctx.scenario, lore, summary: meta.summary ?? '', scene: renderScene(readable(ctx.history).slice(-20)),
    }), 3000, 0.9);
    // The chat may have been deleted while the model was thinking.
    await loadChatMeta(chatId);
    return createWorld({
      version: 1, chatId, createdAt: Date.now(), enabled: true, tempo: 'alive',
      seed: parseInt(hashText(randomUUID()), 36), base: baseFrom(raw, ctx, cast), ticks: [], destinies: [],
    });
  })().finally(() => births.delete(chatId));
  births.set(chatId, run);
  return run;
}

// ---------- movement ----------

const passes = new Map<string, Promise<void>>();
export const worldWorking = (chatId: string) => passes.has(chatId) || births.has(chatId);

/** Cast added to the chat since the last pass need a place in the world. */
function missingCast(state: WorldState, cast: CastSheet[]): WorldPatch {
  const missing = cast.filter((c) => !state.people[c.id]);
  // Somebody who was already in this world under the same name is the same person, now with a card.
  for (const c of missing) {
    const was = Object.values(state.people).find((p) => !p.id.startsWith('cast:') && p.name.toLowerCase() === c.name.toLowerCase());
    if (was) return { rename: { from: was.id, to: c.id } };
  }
  const people = missing.map((c) => ({ id: c.id, name: c.name, role: '', met: true, appearances: 1 }));
  return people.length ? { people, present: [...state.present, ...people.map((p) => p.id)] } : {};
}

const SPAN_WORDS: Record<SkipSpan, string> = {
  while: 'A couple of hours', tonight: 'The rest of the day until evening', tomorrow: 'The night, until morning', days: 'A few days', weeks: 'A couple of weeks',
};

/** Without people who are no longer in the cast, or whom the player now plays: the world must not live their lives. */
function onlyCurrent(state: WorldState, cast: CastSheet[]): WorldState {
  const now = new Set(cast.map((c) => c.id));
  const keep = (id: string) => !id.startsWith('cast:') || now.has(id);
  return { ...state, present: state.present.filter(keep), people: Object.fromEntries(Object.entries(state.people).filter(([id]) => keep(id))) };
}

/** Hand edits made while the pass was thinking come first; the pass is laid on top of them. */
function afterEdits(file: WorldFile, tick: WorldTick, history: ChatMessage[]): WorldTick {
  const added: WorldTick[] = [];
  for (let t = foldWorld(file, history).head; t && t.id !== tick.parentId; t = file.ticks.find((x) => x.id === t!.parentId) ?? null) {
    if (t.kind !== 'edit') return tick;
    added.unshift(t);
  }
  let json = JSON.stringify(tick.patch);
  for (const { patch } of added) if (patch.rename) json = json.replaceAll(JSON.stringify(patch.rename.from), JSON.stringify(patch.rename.to));
  return added.length ? { ...tick, parentId: added.at(-1)!.id, patch: JSON.parse(json) } : tick;
}

async function pass(chatId: string, skip?: SkipSpan): Promise<void> {
  const file = await loadWorld(chatId);
  if (!file?.enabled) return;
  const ctx = await loadStoryContext(chatId);
  const { state: folded, head } = foldWorld(file, ctx.history);
  const unread = unreadMessages(ctx.history, head);
  // Only words count as a jump when they are narrated or played, and only new ones.
  if (!skip && !passDue(file.tempo, unread, unread.length >= 2 && unread.some((m) => mentionsTimeJump(m.text)))) return;
  const anchor = makeAnchor(ctx.history, head);
  if (!anchor) return;

  const cast = await castSheets(ctx);
  const joined = missingCast(folded, cast);
  const before = onlyCurrent(applyPatch(folded, joined), cast);
  const storyCount = readable(ctx.history).length;
  const pc: PassContext = {
    ownerName: ctx.owner.name, storyCount, destinies: file.destinies,
    minutes: skip ? skipMinutes(before.clock, skip) : undefined,
  };
  const castIds = cast.map((c) => c.id).filter((id) => before.people[id]);
  // While time is skipped nobody is on stage, so everybody has somewhere to be.
  const start: WorldState = skip ? { ...before, present: [] } : before;
  const recent = readable(ctx.history);
  const lead = renderScene(recent.slice(0, recent.length - unread.length).slice(-4), 1800);

  const lives = whoseTurn(start, cast, diceFor(file.seed, anchor.messageId, 'turn'));
  const rawWill = await ask(ctx.settings, 'world.will', willPrompt({
    state: start, ownerName: ctx.owner.name, cast, scene: renderScene(unread), lead, skipped: skip ? SPAN_WORDS[skip] : undefined,
    people: lives, mover: skip ? undefined : pickMover(lives, start, file.tempo, diceFor(file.seed, anchor.messageId, 'mover')),
  }), 2200, 0.8);
  const will = readWill(skip ? { ...rawWill, present: [], open: true } : rawWill, start, pc);
  if (skip) will.patch.present = castIds;
  const lived = applyPatch(before, will.patch);
  lived.pulse = { ...lived.pulse, tension: will.pulse.tension ?? lived.pulse.tension, open: will.pulse.open ?? lived.pulse.open };

  let roll = rollDice({ state: lived, seed: file.seed, anchorId: anchor.messageId, tempo: file.tempo, storyCount, destinies: file.destinies, force: !!skip });
  let fate: { patch: WorldPatch; weight: number } = { patch: {}, weight: 0 };
  let error: WorldFile['error'];
  if (roll.kind !== 'quiet') {
    try {
      const scene = renderScene(recent.slice(-10), 4500);
      const rawFate = await ask(ctx.settings, 'world.fate', fatePrompt({
        state: lived, ownerName: ctx.owner.name, castNames: cast.map((c) => c.name), destinies: activeDestinies(file.destinies, lived),
        roll, scene, skipped: skip ? SPAN_WORDS[skip] : undefined, setting: ctx.scenario,
      }), 1400, 1);
      fate = readFate(rawFate, lived, roll, { ...pc, scene, castNames: cast.map((c) => c.name) });
    } catch (err: any) {
      // What people did still stands; the event simply did not come off.
      error = { at: Date.now(), message: err?.message ?? 'The world could not finish that.' };
      roll = { kind: 'quiet' };
    }
  }
  const pulse = nextPulse(lived.pulse, roll, will.pulse, fate.weight);
  if (fate.patch.people?.some((p) => p.id.startsWith('p') && !lived.people[p.id]) || will.patch.people?.some((p) => !before.people[p.id])) {
    pulse.lastStrangerAt = storyCount;
  }
  const tick: WorldTick = {
    id: randomUUID(), parentId: head?.id ?? null, kind: skip ? 'skip' : 'pass', madeAt: Date.now(), anchor,
    patch: { ...joinPatches(joinPatches(joined, will.patch), fate.patch), pulse },
  };
  await updateWorld(chatId, (now) => (now.createdAt !== file.createdAt ? null
    : compactWorld({ ...now, ticks: [...now.ticks, afterEdits(now, tick, ctx.history)], error }, ctx.history)));
}

function run(chatId: string, skip?: SkipSpan): Promise<void> {
  const job = pass(chatId, skip).catch(async (err: Error) => {
    console.error('[world] pass failed:', err.message);
    await updateWorld(chatId, (f) => ({ ...f, error: { at: Date.now(), message: err.message } })).catch(() => undefined);
    if (skip) throw err;
  }).finally(() => { if (passes.get(chatId) === job) passes.delete(chatId); });
  passes.set(chatId, job);
  return job;
}

/** After a turn. Fire and forget: starts a world for a fresh conversation, moves an existing one when it is due. */
export async function turnTheWorld(chatId: string): Promise<void> {
  if (worldWorking(chatId)) return;
  if (await loadWorld(chatId)) return run(chatId);
  const ctx = await loadStoryContext(chatId);
  if (ctx.settings.worldAutoStart === false || readable(ctx.history).length > AUTO_START_MAX_MESSAGES) return;
  if ((await loadChatMeta(chatId)).worldRemoved) return;
  await startWorld(chatId);
}

/** Let time go by. Waits, because the next scene depends on it. */
export async function skipTime(chatId: string, span: SkipSpan): Promise<void> {
  await passes.get(chatId)?.catch(() => undefined);
  await run(chatId, span);
}

// ---------- reading ----------

export interface TurnWorld { file: WorldFile; state: WorldState; unread: ChatMessage[] }

/** The world as this transcript knows it, or null when there is none to speak of. */
export async function worldForTurn(chatId: string, history: ChatMessage[]): Promise<TurnWorld | null> {
  const file = await loadWorld(chatId);
  if (!file?.enabled) return null;
  const { state, head } = foldWorld(file, history);
  return { file, state, unread: unreadMessages(history, head) };
}

/** A change made by hand, anchored like any other so that rewinding undoes it too. */
export async function editWorld(chatId: string, patch: WorldPatch): Promise<void> {
  const ctx = await loadStoryContext(chatId);
  await updateWorld(chatId, (file) => {
    const { head } = foldWorld(file, ctx.history);
    if (!readable(ctx.history).length) return { ...file, base: applyPatch(file.base, patch) };
    /**
     * Anchored where the head already is, not at the newest message: an edit has
     * not read the unread turns, and claiming it had would make the next pass skip them.
     */
    if (!head) return { ...file, base: applyPatch(file.base, patch) };
    const tick: WorldTick = { id: randomUUID(), parentId: head.id, kind: 'edit', madeAt: Date.now(), anchor: head.anchor, patch };
    return { ...file, ticks: [...file.ticks, tick] };
  });
}
