/** The living world: what is true, what the user has decreed, and what happens next. */
import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { CharacterCard } from '../../shared/types';
import { clockTime, describeWhen, type SkipSpan } from '../../shared/world/clock';
import { playerKnows } from '../../shared/world/compose';
import { leadHasWaited, nextBeat, presentNow, STAGES, walkOnAddressed } from '../../shared/world/engine';
import { castId, characterIdOf, type Destiny, type WorldFile, type WorldView } from '../../shared/world/types';
import { genesisPrompt } from '../../shared/engine/agents';
import { parseModelJson } from '../lib/parseModelJson';
import { loadStoryContext } from '../phone/context';
import { utilityConnection } from '../providers/router';
import { generateOnce } from '../providers/text';
import { dirs, writeJsonAtomic } from '../storage';
import { editWorld, skipTime, startWorld, worldForTurn, worldWorking } from '../world/service';
import { deleteWorld, loadWorld, updateWorld } from '../world/store';
import { foldWorld, readable, unreadMessages } from '../../shared/world/fold';
import { loadMessages, patchChatMeta } from './chats';

export const world = Router();

const fail = (res: Response, err: any) => {
  console.error('[world]', err);
  res.status(err?.status ?? 502).json({ error: err?.message ?? 'The world could not do that.' });
};

const EMPTY: WorldView = {
  exists: false, enabled: false, tempo: 'alive', when: '', time: '', place: '', people: [], events: [], threads: [],
  openThreads: 0, destinies: [], working: false, curtain: false,
};

/** What the World panel shows. Without `curtain`, only what the player has met or learned. */
export async function worldView(chatId: string, curtain: boolean): Promise<WorldView> {
  const file = await loadWorld(chatId);
  if (!file) return { ...EMPTY, working: worldWorking(chatId) };
  const messages = await loadMessages(chatId);
  const { state, head } = foldWorld(file, messages);
  const here = new Set(presentNow(state, unreadMessages(messages, head)));
  const causeText = (id?: string) => state.events.find((e) => e.id === id)?.what;
  return {
    exists: true, enabled: file.enabled, tempo: file.tempo,
    when: describeWhen(state.clock), time: clockTime(state.clock), place: state.place,
    people: Object.values(state.people).filter((p) => curtain || p.met || here.has(p.id)).map((p) => ({
      id: p.id, name: p.name, role: p.role, characterId: characterIdOf(p.id) ?? undefined, here: here.has(p.id),
      met: !!p.met || here.has(p.id), appearances: p.appearances,
      ...(curtain ? { doing: p.doing, where: p.where, want: p.want, secret: p.secret } : {}),
    })).sort((a, b) => Number(b.here) - Number(a.here) || b.appearances - a.appearances),
    events: state.events.filter((e) => curtain || playerKnows(e)).slice(-60).reverse().map((e) => ({
      id: e.id, when: describeWhen(e.at), what: e.what, hidden: !playerKnows(e), because: curtain ? causeText(e.cause) : undefined,
    })),
    threads: curtain ? state.threads.map(({ id, title, truth, filled, size, status }) => ({ id, title, truth, filled, size, status })) : [],
    openThreads: state.threads.filter((t) => t.status === 'open').length,
    destinies: file.destinies.map((d) => {
      const p = state.fates[d.id];
      const stage = p?.stage ?? 0;
      return { ...d, status: stage === 4 ? 'fulfilled' as const : d.status, stage, stageLabel: STAGES[stage], resisted: curtain ? p?.resisted ?? [] : [] };
    }),
    working: worldWorking(chatId), curtain, error: file.error?.message,
  };
}

const curtainOf = (req: { query: Record<string, unknown> }) => req.query.curtain === '1';
const missing = (res: Response) => res.status(404).json({ error: 'This story has no living world yet.' });

world.get('/world/:chatId', async (req, res) => {
  try { res.json(await worldView(req.params.chatId, curtainOf(req))); } catch (err) { fail(res, err); }
});

world.post('/world/:chatId/start', async (req, res) => {
  try {
    await startWorld(req.params.chatId);
    await updateWorld(req.params.chatId, (f) => ({ ...f, enabled: true }));
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

world.patch('/world/:chatId', async (req, res) => {
  try {
    const { enabled, tempo } = req.body ?? {};
    const change: Partial<WorldFile> = {};
    if (typeof enabled === 'boolean') change.enabled = enabled;
    if (['calm', 'alive', 'stormy'].includes(tempo)) change.tempo = tempo;
    if (!await updateWorld(req.params.chatId, (f) => ({ ...f, ...change }))) return missing(res);
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

world.delete('/world/:chatId', async (req, res) => {
  try {
    await patchChatMeta(req.params.chatId, async (meta) => { meta.worldRemoved = true; });
    await deleteWorld(req.params.chatId);
    res.json(EMPTY);
  } catch (err) { fail(res, err); }
});

/**
 * What should happen before or after a reply.
 * `personId`: a walk-on is being spoken to and should answer instead of the cast.
 * `cueId`: something is ready to enter the scene.
 */
world.get('/world/:chatId/next', async (req, res) => {
  try {
    const ctx = await loadStoryContext(req.params.chatId);
    const w = await worldForTurn(req.params.chatId, ctx.history);
    if (!w) return res.json({});
    const personId = walkOnAddressed(w.state, ctx.history, w.unread, ctx.cast.map((c) => c.name));
    if (personId) return res.json({ personId, name: w.state.people[personId].name, leadToo: leadHasWaited(ctx.history) });
    const last = readable(ctx.history).at(-1);
    // Never answer the player with an event instead of a reply.
    if (last?.controlledBy === 'human') return res.json({});
    const cue = nextBeat(w.state, ctx.history, w.file.tempo);
    res.json(cue ? { cueId: cue.id } : {});
  } catch (err) { fail(res, err); }
});

const SPANS: SkipSpan[] = ['while', 'tonight', 'tomorrow', 'days', 'weeks'];

world.post('/world/:chatId/skip', async (req, res) => {
  const span = req.body?.span as SkipSpan;
  if (!SPANS.includes(span)) return res.status(400).json({ error: 'Choose how much time should pass.' });
  try {
    const { chatId } = req.params;
    if (!(await loadWorld(chatId))?.enabled) return missing(res);
    await skipTime(chatId, span);
    const history = await loadMessages(chatId);
    const w = await worldForTurn(chatId, history);
    const cue = w && nextBeat(w.state, history, w.file.tempo);
    res.json({ cueId: cue?.kind === 'opening' ? cue.id : null, view: await worldView(chatId, curtainOf(req)) });
  } catch (err) { fail(res, err); }
});

// ---------- destinies ----------

function destinyFields(body: any): Partial<Destiny> {
  const out: Partial<Destiny> = {};
  if (typeof body?.text === 'string' && body.text.trim()) out.text = body.text.trim().slice(0, 400);
  if (['drift', 'pull', 'bound'].includes(body?.strength)) out.strength = body.strength;
  if (['slow', 'steady', 'soon'].includes(body?.pace)) out.pace = body.pace;
  if (['active', 'paused'].includes(body?.status)) out.status = body.status;
  return out;
}

world.post('/world/:chatId/destinies', async (req, res) => {
  const fields = destinyFields(req.body);
  if (!fields.text) return res.status(400).json({ error: 'Say what should come to pass.' });
  try {
    const destiny: Destiny = {
      strength: 'pull', pace: 'steady', status: 'active', ...fields, text: fields.text,
      id: `d${randomUUID().slice(0, 6)}`, createdAt: Date.now(),
    };
    if (((await loadWorld(req.params.chatId))?.destinies.length ?? 0) >= 8) return res.status(400).json({ error: 'Eight is as many as a world can carry. Remove one first.' });
    if (!await updateWorld(req.params.chatId, (f) => ({ ...f, destinies: [...f.destinies, destiny] }))) return missing(res);
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

world.patch('/world/:chatId/destinies/:id', async (req, res) => {
  try {
    const fields = destinyFields(req.body);
    await updateWorld(req.params.chatId, (f) => ({ ...f, destinies: f.destinies.map((d) => (d.id !== req.params.id ? d
      // Different words are a different destiny, and it starts from the beginning.
      : { ...d, ...fields, ...(fields.text && fields.text !== d.text ? { id: `d${randomUUID().slice(0, 6)}` } : {}) })) }));
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

world.delete('/world/:chatId/destinies/:id', async (req, res) => {
  try {
    await updateWorld(req.params.chatId, (f) => ({ ...f, destinies: f.destinies.filter((d) => d.id !== req.params.id) }));
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

// ---------- people ----------

world.delete('/world/:chatId/people/:id', async (req, res) => {
  if (req.params.id.startsWith('cast:')) return res.status(400).json({ error: 'Remove cast members from the Cast tab.' });
  try {
    await editWorld(req.params.chatId, { removePeople: [req.params.id] });
    res.json(await worldView(req.params.chatId, curtainOf(req)));
  } catch (err) { fail(res, err); }
});

/** A walk-on earns a character card. The client then adds the card to the chat like any other. */
world.post('/world/:chatId/people/:id/promote', async (req, res) => {
  try {
    const { chatId, id: personId } = req.params;
    const ctx = await loadStoryContext(chatId);
    const w = await worldForTurn(chatId, ctx.history);
    const person = w?.state.people[personId];
    if (!w || !person || personId.startsWith('cast:')) return res.status(404).json({ error: 'That person is no longer in this world.' });
    // Their secret stays in the world, where only they know it; a card is something the player reads.
    const facts = [
      `${person.name}, ${person.role}`, person.look && `Looks: ${person.look}`, person.voice && `Talks: ${person.voice}`,
      person.want && `Wants: ${person.want}`, person.doing && `Lately: ${person.doing}`,
    ].filter(Boolean).join('\n');
    const p = genesisPrompt({
      hint: `${person.name} has already appeared in this story as a minor figure and now gets a full part. Keep the name and every fact exactly:\n${facts}`,
      history: ctx.history, existingNames: ctx.cast.map((c) => c.name),
    });
    const raw = await generateOnce(utilityConnection(ctx.settings), p.system, p.user, { maxTokens: 1500, jsonMode: true, timeoutMs: 90_000 });
    let draft: any;
    try { draft = parseModelJson(raw, 'Character'); } catch { throw new Error('The model could not write that character. Try again.'); }
    const id = `${person.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 8)}`;
    const card: CharacterCard = {
      id, name: person.name,
      description: String(draft.description || facts), personality: String(draft.personality ?? ''), scenario: '',
      first_mes: '', mes_example: '', creator_notes: 'Met in a living world.', system_prompt: '', post_history_instructions: '',
      alternate_greetings: [], tags: Array.isArray(draft.tags) ? draft.tags.map(String).slice(0, 6) : [], creator: 'Reverie World',
      character_version: '1', extensions: { talkativeness: 0.5, genesis: true }, createdAt: Date.now(),
    };
    await writeJsonAtomic(path.join(dirs.characters, `${id}.json`), card);
    await editWorld(chatId, { rename: { from: personId, to: castId(id) } });
    res.json({ card });
  } catch (err) { fail(res, err); }
});
