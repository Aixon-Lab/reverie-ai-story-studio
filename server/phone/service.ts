/**
 * The phone's behaviour: setting it up, texting, posting and the reactions that
 * follow.
 *
 * ## Respond fast, write in the background
 *
 * Every action the owner takes is saved and returned at once. The replies and
 * reactions it provokes are written afterwards and stamped with *future* times,
 * so they arrive the way they do on a real phone — a like after twenty seconds,
 * a reply after three minutes, a creepy DM after five. The UI simply shows
 * whatever has `at <= now` and polls while open.
 *
 * ## Who writes what
 *
 * Cast members write in their own voice from their card, on the main roleplay
 * model (the model the owner chose for characters). Crowd personas write on
 * the utility model. Decisions about *whether* and *when* anyone reacts go to
 * the decision model when it is enabled, and to the writing model otherwise.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AppSettings, CharacterCard, ImageConnection, PhoneSettings } from '../../shared/types';
import {
  arrivalTimes, DEFAULT_PHONE_SETTINGS, emptyPhone, planCrowd, sanitizeHandle, seededRandom, GRAM_ARCHETYPES,
  type GramArchetype, type GramComment, type GramPersona, type GramPost, type PhoneEvent, type PhoneMessage,
  type PhoneNotification, type PhoneState, type PhoneThread,
} from '../../shared/phone';
import { generateOnce } from '../providers/text';
import { route } from '../providers/router';
import { generateImage } from '../providers/image';
import { getSecret, dirs, writeBlob, writeJsonAtomic } from '../storage';
import { parseModelJson } from '../lib/parseModelJson';
import { runWithPurpose } from '../lib/sessionLog';
import { DEFAULT_LOCAL_VISION, generateOnceLocalVision, type LocalVisionConfig } from '../providers/localVision';
import { decidePostReactions, decideReplyTiming, decideWhoTextsFirst, type ReactionAction } from '../decisions/phone';
import { loadStoryContext, relationToOwner, type StoryContext } from './context';
import { withPhone, loadPhone } from './store';
import {
  cameraPrompt, castTextPrompt, commentReplyPrompt, macro, personaDmPrompt, phoneEventLine,
  postReactionsPrompt, setupPrompt,
} from './prompts';

const id = () => randomUUID().slice(0, 12);
const TIMEOUT = 90_000;


export function phoneSettingsOf(settings: AppSettings): PhoneSettings {
  return { ...DEFAULT_PHONE_SETTINGS, ...(settings.phone ?? {}) };
}

/** Background failures are logged, never thrown at a request that already returned. */
function background(label: string, fn: () => Promise<void>): void {
  void runWithPurpose(`phone: ${label}`, fn).catch((err) => console.error(`[phone] ${label} failed:`, err?.message ?? err));
}

function feeling(rel: Awaited<ReturnType<typeof relationToOwner>>): string | undefined {
  if (!rel) return undefined;
  const parts: string[] = [];
  const say = (v: number, hi: string, lo?: string) => { if (v > 0.25) parts.push(hi); else if (lo && v < -0.25) parts.push(lo); };
  say(rel.trust, 'trusts them', 'distrusts them');
  say(rel.affection, 'fond of them', 'dislikes them');
  say(rel.respect, 'respects them', 'looks down on them');
  say(rel.fear, 'afraid of them');
  say(rel.resentment, 'resents them');
  const model = rel.model?.trim() ? ` — ${rel.model.trim().slice(0, 220)}` : '';
  return (parts.join(', ') || 'no strong feeling yet') + model;
}

async function writeJson<T>(conn: AppSettings['textConnection'], p: { system: string; user: string }, label: string, maxTokens = 900): Promise<T> {
  const raw = await runWithPurpose(`phone: ${label}`, () => generateOnce(conn, p.system, p.user, { maxTokens, jsonMode: true, temperature: 0.95, timeoutMs: TIMEOUT }));
  return parseModelJson(raw, label) as T;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const count = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(50_000_000, Math.round(Number(v)))) : d);

function nameOf(state: PhoneState, who: string): string {
  if (who === 'me') return state.owner.name;
  return state.contacts.find((c) => c.id === who)?.name
    ?? state.gram.personas.find((p) => p.id === who)?.displayName ?? 'Someone';
}

function notify(state: PhoneState, n: Omit<PhoneNotification, 'id' | 'read'>): void {
  state.notifications.push({ ...n, id: id(), read: false });
}

function event(state: PhoneState, e: Omit<PhoneEvent, 'id'>): void {
  state.events.push({ ...e, id: id() });
  state.events.sort((a, b) => a.at - b.at);
}

function castCard(ctx: StoryContext, characterId?: string): CharacterCard | undefined {
  return characterId ? ctx.cast.find((c) => c.id === characterId) : undefined;
}

/** Off-screen contacts have no card; give them one from the note the setup wrote. */
function npcCard(name: string, note: string | undefined): CharacterCard {
  return { id: `npc:${name}`, name, description: note ? `${name} — ${note}.` : name, personality: '', scenario: '', first_mes: '', mes_example: '',
    creator_notes: '', system_prompt: '', post_history_instructions: '', alternate_greetings: [], tags: [], creator: '', character_version: '', extensions: {} };
}

// ---------- setup ----------

/**
 * Spin up the phone from the story: account, contacts, the cast's own
 * accounts, and a crowd of followers with small personas.
 */
export async function initPhone(chatId: string, opts: { force?: boolean } = {}): Promise<PhoneState> {
  const existing = await loadPhone(chatId);
  if (existing && !opts.force) return existing;
  const ctx = await loadStoryContext(chatId);
  const conn = route(ctx.settings, 'write').primary;
  type Setup = {
    account?: Record<string, unknown>;
    castAccounts?: Record<string, unknown>[];
    extraContacts?: Record<string, unknown>[];
    crowd?: Record<string, unknown>[];
  };
  const setup = await writeJson<Setup>(conn, setupPrompt(ctx), 'phone setup', 3200);
  const now = Date.now();
  const state = emptyPhone(chatId, { name: ctx.owner.name, characterId: ctx.owner.characterId, appearance: ctx.owner.description.slice(0, 1200) }, now);
  const a = setup.account ?? {};
  state.gram.account = {
    handle: sanitizeHandle(str(a.handle, 30), ctx.owner.name),
    displayName: str(a.displayName, 40) || ctx.owner.name,
    bio: str(a.bio, 150),
    private: bool(a.private, false),
    followers: count(a.followers, 240),
    following: count(a.following, 180),
  };
  const seenHandles = new Set([state.gram.account.handle]);
  const unique = (h: string, fallback: string) => {
    let handle = sanitizeHandle(h, fallback);
    while (seenHandles.has(handle)) handle = `${handle.slice(0, 20)}${Math.floor(Math.random() * 90 + 10)}`;
    seenHandles.add(handle);
    return handle;
  };
  for (const card of ctx.cast) {
    const entry = (setup.castAccounts ?? []).find((c) => c.characterId === card.id) ?? {};
    state.contacts.push({ id: `c-${id()}`, name: card.name, characterId: card.id, note: str(entry.contactNote, 40) || undefined });
    state.gram.personas.push({
      id: `p-${id()}`, handle: unique(str(entry.handle, 30), card.name), displayName: card.name, archetype: 'friend',
      vibe: macro(card.personality || card.description, card.name, ctx.owner.name).replace(/\s+/g, ' ').slice(0, 200),
      bio: str(entry.bio, 150), characterId: card.id, followsMe: bool(entry.followsMe, true), iFollow: bool(entry.iFollow, true),
      hue: Math.floor(Math.random() * 360), followers: Math.round(80 + Math.random() * 900),
    });
  }
  for (const extra of (setup.extraContacts ?? []).slice(0, 3)) {
    const name = str(extra.name, 40);
    if (name) state.contacts.push({ id: `c-${id()}`, name, note: str(extra.note, 60) || undefined });
  }
  for (const c of (setup.crowd ?? []).slice(0, 26)) {
    const archetype = (GRAM_ARCHETYPES as string[]).includes(String(c.archetype)) ? c.archetype as GramArchetype : 'acquaintance';
    const displayName = str(c.displayName, 40) || str(c.handle, 30);
    if (!displayName) continue;
    state.gram.personas.push({
      id: `p-${id()}`, handle: unique(str(c.handle, 30), displayName), displayName, archetype,
      vibe: str(c.vibe, 240), bio: str(c.bio, 150), followsMe: bool(c.followsMe, true), iFollow: bool(c.iFollow, false),
      hue: Math.floor(Math.random() * 360), followers: count(c.followers, 300),
    });
  }
  state.gram.account.following = Math.max(state.gram.account.following, state.gram.personas.filter((p) => p.iFollow).length);
  state.gram.account.followers = Math.max(state.gram.account.followers, state.gram.personas.filter((p) => p.followsMe).length);
  await withPhone(chatId, async () => ({ state, result: undefined }));
  return state;
}

// ---------- photos ----------

export type PhotoInput =
  | { kind: 'camera'; request: string; selfie?: boolean }
  | { kind: 'upload'; dataUrl: string; alt?: string }
  | { kind: 'gallery'; imageId: string };

export class PhoneCameraError extends Error {}

/** The camera connection, honouring the ZDR gate on OpenAI direct. */
async function cameraConnection(settings: AppSettings): Promise<{ conn: ImageConnection; quality: PhoneSettings['quality'] } | null> {
  const ps = phoneSettingsOf(settings);
  if (ps.camera === 'openai') {
    if (!await getSecret('image.openai.apiKey')) return null;
    if (!ps.openaiZdrConfirmed) {
      throw new PhoneCameraError('The phone camera is set to OpenAI, which only guarantees zero data retention for organizations OpenAI has approved. Confirm your organization has ZDR in Phone settings, or switch the camera to an OpenRouter ZDR model.');
    }
    return { conn: { provider: 'openai', model: ps.openaiModel || 'gpt-image-1-mini' }, quality: ps.quality };
  }
  if (ps.camera === 'openrouter') {
    if (!await getSecret('image.openrouter.apiKey')) return null;
    // zdrFetch forces zdr/data_collection on this call; a model with no ZDR route is refused, not downgraded.
    return { conn: { provider: 'openrouter', model: ps.openrouterModel }, quality: ps.quality };
  }
  return settings.imageConnection.provider ? { conn: settings.imageConnection, quality: ps.quality } : null;
}

/** Save an image blob the way the rest of the app does, so `/api/images/:id` serves it. */
async function saveImage(b64: string, meta: Record<string, unknown>): Promise<string> {
  const imageId = randomUUID();
  await writeBlob(path.join(dirs.images, `${imageId}.png`), Buffer.from(b64, 'base64'));
  await writeJsonAtomic(path.join(dirs.images, `${imageId}.meta.json`), { ...meta, ts: Date.now() });
  return imageId;
}

/**
 * Describe an uploaded photo without it leaving the machine.
 *
 * Uses the on-device vision model only. If that is unavailable the owner's own
 * alt text stands in; there is no cloud fallback for a personal photo.
 */
async function describeUpload(settings: AppSettings, mime: string, b64: string, alt?: string): Promise<string> {
  const cfg: LocalVisionConfig = { ...DEFAULT_LOCAL_VISION, ...(settings.localVision ?? {}) };
  if (cfg.enabled) {
    try {
      const text = await generateOnceLocalVision(cfg, '', 'Describe this photo in two plain sentences as someone scrolling past it would see it: who or what is in it, what they wear and do, the setting and the mood. No speculation about identity.', [{ mime, b64 }], { maxTokens: 160 });
      if (text.trim()) return text.trim() + (alt?.trim() ? ` (${alt.trim()})` : '');
    } catch { /* fall through to alt text */ }
  }
  return alt?.trim() || 'a photo';
}

export async function resolvePhoto(chatId: string, ctx: StoryContext, photo: PhotoInput): Promise<{ imageId?: string; text: string }> {
  if (photo.kind === 'gallery') {
    const state = await loadPhone(chatId);
    const hit = state?.gallery.find((g) => g.imageId === photo.imageId);
    return { imageId: photo.imageId, text: hit?.text ?? 'a photo' };
  }
  if (photo.kind === 'upload') {
    const m = /^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/s.exec(photo.dataUrl);
    if (!m) throw new PhoneCameraError('That file is not a PNG, JPEG or WebP image.');
    if (m[2].length > 14_000_000) throw new PhoneCameraError('That photo is too large (10 MB limit).');
    const text = await describeUpload(ctx.settings, m[1], m[2], photo.alt);
    const imageId = await saveImage(m[2], { source: 'phone-upload', description: text });
    return { imageId, text };
  }
  const conn = route(ctx.settings, 'write').primary;
  const shot = await writeJson<{ prompt?: string; description?: string }>(conn, cameraPrompt(ctx, photo.request, photo.selfie === false ? 'photo' : 'selfie'), 'phone camera', 500);
  const prompt = str(shot.prompt, 1200) || photo.request;
  const text = str(shot.description, 300) || photo.request;
  const camera = await cameraConnection(ctx.settings);
  if (!camera) return { text };
  const img = await generateImage(camera.conn, { prompt, aspect: '3:4', quality: camera.quality });
  const imageId = await saveImage(img.b64, { prompt, model: img.model, source: 'phone-camera', description: text });
  return { imageId, text };
}

// ---------- texting ----------

function threadFor(state: PhoneState, app: PhoneThread['app'], members: string[]): PhoneThread {
  const key = members.slice().sort().join('|');
  let t = state.threads.find((x) => x.app === app && x.members.slice().sort().join('|') === key);
  if (!t) {
    t = { id: `t-${id()}`, app, members, messages: [], readUpTo: 0 };
    state.threads.push(t);
  }
  return t;
}

function typingDelay(text: string, rand: () => number): number {
  return Math.round(1500 + text.length * (40 + rand() * 60));
}

const TIMING_MS = { now: [4_000, 40_000], soon: [60_000, 4 * 60_000], later: [12 * 60_000, 45 * 60_000] } as const;

/** Send a text (or photo) in Messages, then let each recipient decide what to do. */
export async function sendText(chatId: string, input: { threadId?: string; to?: string[]; text?: string; photo?: PhotoInput }): Promise<PhoneState> {
  const ctx = await loadStoryContext(chatId);
  const photo = input.photo ? await resolvePhoto(chatId, ctx, input.photo) : undefined;
  const text = str(input.text, 4000);
  if (!text && !photo) throw new PhoneCameraError('Nothing to send.');
  const now = Date.now();
  const { state, thread } = await withPhone(chatId, async (s) => {
    if (!s) throw new PhoneCameraError('Set the phone up first.');
    const t = input.threadId ? s.threads.find((x) => x.id === input.threadId)
      : threadFor(s, 'messages', (input.to ?? []).filter((m) => s.contacts.some((c) => c.id === m)));
    if (!t || !t.members.length) throw new PhoneCameraError('Pick who to text.');
    t.messages.push({ id: id(), from: 'me', text: text || undefined, imageId: photo?.imageId, imageText: photo?.text, at: now });
    t.readUpTo = t.messages.length;
    t.leftOnRead = [];
    if (photo?.imageId) s.gallery.unshift({ imageId: photo.imageId, text: photo.text, at: now });
    const what = [text ? `"${text.slice(0, 160)}"` : '', photo ? `a photo (${photo.text.slice(0, 120)})` : ''].filter(Boolean).join(' and ');
    event(s, { at: now, actor: 'me', kind: 'text', summary: `${s.owner.name} texted ${t.members.map((m) => nameOf(s, m)).join(', ')}: ${what}`, audience: t.members, threadId: t.id });
    return { state: s, result: { state: s, thread: t } };
  });
  background('replies', () => replyInThread(chatId, ctx, thread.id));
  return state;
}

async function replyInThread(chatId: string, ctx: StoryContext, threadId: string): Promise<void> {
  const state = await loadPhone(chatId);
  const thread = state?.threads.find((t) => t.id === threadId);
  if (!state || !thread) return;
  const rand = Math.random;
  // In a group chat, not everyone answers every message.
  const members = thread.members.length > 1 ? thread.members.filter(() => rand() < 0.6).slice(0, 2) : thread.members;
  let clock = Date.now();
  for (const member of members) {
    const contact = state.contacts.find((c) => c.id === member);
    if (!contact) continue;
    const card = castCard(ctx, contact.characterId) ?? npcCard(contact.name, contact.note);
    const rel = contact.characterId ? feeling(await relationToOwner(chatId, card, ctx.owner.name)) : undefined;
    const lines = thread.messages.slice(-12).map((m) => `${nameOf(state, m.from)}: ${m.text ?? ''}${m.imageText ? ` [photo: ${m.imageText}]` : ''}`).join('\n');
    const timing = (await decideReplyTiming(ctx.settings, { name: card.name, essence: `${card.description} ${card.personality}`, feeling: rel, ownerName: ctx.owner.name, thread: lines, scene: ctx.transcript })) ?? 'now';
    if (timing === 'on_read') {
      await withPhone(chatId, async (s) => {
        const t = s?.threads.find((x) => x.id === threadId);
        if (!s || !t) return { state: null, result: undefined };
        t.leftOnRead = [...new Set([...(t.leftOnRead ?? []), member])];
        event(s, { at: clock + 20_000, actor: member, kind: 'ignore', summary: `${card.name} read ${s.owner.name}'s text and did not reply`, audience: [member], threadId });
        return { state: s, result: undefined };
      });
      continue;
    }
    const [lo, hi] = TIMING_MS[timing];
    clock += lo + rand() * (hi - lo);
    const conn = contact.characterId ? ctx.settings.textConnection : route(ctx.settings, 'write').primary;
    const out = await writeJson<{ bubbles?: unknown[]; photo?: unknown }>(conn,
      castTextPrompt(ctx, state, thread, card, { relation: rel, mood: 'reply', nameOf: (w) => nameOf(state, w) }), `text from ${card.name}`, 600);
    const bubbles = (Array.isArray(out.bubbles) ? out.bubbles : []).map((b) => str(b, 1200)).filter(Boolean).slice(0, 4);
    if (!bubbles.length) {
      await withPhone(chatId, async (s) => {
        const t = s?.threads.find((x) => x.id === threadId);
        if (!s || !t) return { state: null, result: undefined };
        t.leftOnRead = [...new Set([...(t.leftOnRead ?? []), member])];
        event(s, { at: clock, actor: member, kind: 'ignore', summary: `${card.name} read ${s.owner.name}'s text and did not reply`, audience: [member], threadId });
        return { state: s, result: undefined };
      });
      continue;
    }
    const photoText = str(out.photo, 300);
    await deliver(chatId, ctx, threadId, member, card.name, bubbles, photoText, clock, rand);
  }
}

/** Put a sender's bubbles into a thread at staggered future times, with a notification. */
async function deliver(chatId: string, ctx: StoryContext, threadId: string, from: string, name: string, bubbles: string[],
  photoText: string, start: number, rand: () => number): Promise<void> {
  let photo: { imageId?: string; text: string } | undefined;
  if (photoText) {
    // A cast member's photo is generated from words only, like the owner's.
    try {
      const camera = await cameraConnection(ctx.settings);
      if (camera) {
        const img = await generateImage(camera.conn, { prompt: `${photoText}. Casual smartphone photo, natural light, realistic.`, aspect: '3:4', quality: camera.quality });
        photo = { imageId: await saveImage(img.b64, { source: 'phone-received', description: photoText }), text: photoText };
      } else photo = { text: photoText };
    } catch { photo = { text: photoText }; }
  }
  await withPhone(chatId, async (s) => {
    const t = s?.threads.find((x) => x.id === threadId);
    if (!s || !t) return { state: null, result: undefined };
    let at = start;
    const msgs: PhoneMessage[] = bubbles.map((text) => { at += typingDelay(text, rand); return { id: id(), from, text, at }; });
    if (photo) msgs.push({ id: id(), from, imageId: photo.imageId, imageText: photo.text, at: at + 2500 });
    t.messages.push(...msgs);
    t.messages.sort((a, b) => a.at - b.at);
    t.leftOnRead = (t.leftOnRead ?? []).filter((m) => m !== from);
    if (photo?.imageId) s.gallery.unshift({ imageId: photo.imageId, text: photo.text, at: msgs[msgs.length - 1].at });
    const app = t.app;
    notify(s, { at: msgs[0].at, app, title: app === 'gram' ? `@${s.gram.personas.find((p) => p.id === from)?.handle ?? name}` : name, body: bubbles[0] ?? 'Sent a photo', threadId });
    event(s, { at: msgs[0].at, actor: from, kind: app === 'gram' ? 'dm' : 'text', summary: `${name} ${app === 'gram' ? 'DMed' : 'texted'} ${s.owner.name}: "${bubbles.join(' / ').slice(0, 220)}"${photo ? ` and sent a photo (${photo.text.slice(0, 100)})` : ''}`, audience: [from], threadId });
    return { state: s, result: undefined };
  });
}

// ---------- Gram ----------

export async function createPost(chatId: string, input: { caption?: string; photo: PhotoInput }): Promise<PhoneState> {
  const ctx = await loadStoryContext(chatId);
  const photo = await resolvePhoto(chatId, ctx, input.photo);
  const caption = str(input.caption, 2200);
  const now = Date.now();
  const { state, post } = await withPhone(chatId, async (s) => {
    if (!s) throw new PhoneCameraError('Set the phone up first.');
    const p: GramPost = { id: `g-${id()}`, author: 'me', imageId: photo.imageId, imageText: photo.text, caption, at: now, likes: 0, likedBy: [], viewedBy: [], comments: [] };
    s.gram.posts.unshift(p);
    if (photo.imageId && !s.gallery.some((g) => g.imageId === photo.imageId)) s.gallery.unshift({ imageId: photo.imageId, text: photo.text, at: now });
    event(s, { at: now, actor: 'me', kind: 'post', summary: `${s.owner.name} posted on Gram: ${photo.text.slice(0, 200)}${caption ? ` — caption: "${caption.slice(0, 160)}"` : ''}`, audience: 'followers', postId: p.id });
    return { state: s, result: { state: s, post: p } };
  });
  background('post reactions', () => reactToPost(chatId, ctx, post.id));
  return state;
}

async function reactToPost(chatId: string, ctx: StoryContext, postId: string): Promise<void> {
  const state = await loadPhone(chatId);
  const post = state?.gram.posts.find((p) => p.id === postId);
  if (!state || !post) return;
  const rand = seededRandom(`${postId}:${post.at}`);
  // Cast who can see it: their account follows the owner, or the owner is public.
  const castPersonas = state.gram.personas.filter((p) => p.characterId && (p.followsMe || !state.gram.account.private));
  const cast = await Promise.all(castPersonas.map(async (p) => {
    const card = castCard(ctx, p.characterId)!;
    return card ? { persona: p, card, relation: feeling(await relationToOwner(chatId, card, ctx.owner.name)) } : null;
  })).then((list) => list.filter((x): x is NonNullable<typeof x> => !!x));
  const decided = await decidePostReactions(ctx.settings, {
    ownerName: ctx.owner.name, photo: post.imageText, caption: post.caption, isPrivate: state.gram.account.private,
    cast: cast.map((c) => ({ id: c.card.id, name: c.card.name, essence: `${c.card.description} ${c.card.personality}`, feeling: c.relation })),
    scene: ctx.transcript,
  }, rand);
  const plan = planCrowd(state, post, decided?.heat ?? 1.8, rand);
  const byId = new Map(state.gram.personas.map((p) => [p.id, p]));
  type Out = { heat?: unknown; comments?: { id?: unknown; text?: unknown }[]; dms?: { id?: unknown; text?: unknown }[]; cast?: { characterId?: unknown; action?: unknown; text?: unknown }[] };
  const out = await writeJson<Out>(route(ctx.settings, 'write').primary, postReactionsPrompt(ctx, state, post, {
    commenters: plan.commenters.map((x) => byId.get(x)!).filter(Boolean),
    dmers: plan.dmers.map((x) => byId.get(x)!).filter(Boolean),
    cast: cast.map((c) => ({ card: c.card, action: decided?.actions[c.card.id] ?? 'decide', relation: c.relation })),
    heat: decided?.heat,
  }), 'post reactions', 2600);

  const now = Date.now();
  const comments = (out.comments ?? []).filter((c) => byId.has(String(c.id)) && str(c.text, 600));
  const dms = (out.dms ?? []).filter((c) => byId.has(String(c.id)) && str(c.text, 1200));
  const castOut = cast.map((c) => {
    const row = (out.cast ?? []).find((r) => r.characterId === c.card.id);
    const fixed = decided?.actions[c.card.id];
    const action = (fixed ?? (['ignore', 'view', 'like', 'comment', 'dm'].includes(String(row?.action)) ? row!.action : 'view')) as ReactionAction;
    const text = str(row?.text, 1000);
    // A comment or DM with nothing written degrades to a like — it never invents words.
    return { ...c, action: (action === 'comment' || action === 'dm') && !text ? 'like' as const : action, text };
  });
  const times = arrivalTimes(comments.length + dms.length + castOut.length, now, rand);
  let k = 0;

  await withPhone(chatId, async (s) => {
    const p = s?.gram.posts.find((x) => x.id === postId);
    if (!s || !p) return { state: null, result: undefined };
    const heat = Number(out.heat);
    p.heat = decided?.heat ?? (Number.isFinite(heat) ? Math.max(0, Math.min(4, heat)) : undefined);
    p.likes = plan.likes + castOut.filter((c) => c.action === 'like' || c.action === 'comment').length;
    p.likesFrom = now + 3000;
    p.likesTo = now + 8 * 60_000;
    p.likedBy = plan.likers.slice(0, 40);
    for (const c of comments) {
      const at = times[k++];
      const persona = byId.get(String(c.id))!;
      p.comments.push({ id: id(), author: persona.id, text: str(c.text, 600), at, likes: Math.floor(rand() * 6) });
      notify(s, { at, app: 'gram', title: `@${persona.handle}`, body: `commented: ${str(c.text, 120)}`, postId });
      event(s, { at, actor: persona.id, kind: 'comment', summary: `@${persona.handle} commented on ${s.owner.name}'s post: "${str(c.text, 160)}"`, audience: 'followers', postId });
    }
    for (const d of dms) {
      const at = times[k++];
      const persona = byId.get(String(d.id))!;
      const t = threadFor(s, 'gram', [persona.id]);
      t.messages.push({ id: id(), from: persona.id, text: str(d.text, 1200), at });
      notify(s, { at, app: 'gram', title: `@${persona.handle}`, body: str(d.text, 120), threadId: t.id });
      event(s, { at, actor: persona.id, kind: 'dm', summary: `@${persona.handle} DMed ${s.owner.name} about the post: "${str(d.text, 160)}"`, audience: [persona.id], threadId: t.id });
    }
    for (const c of castOut) {
      const at = times[k++];
      const summary = phoneEventLine(s.owner.name, c.card.name, c.action, 'post');
      if (c.action === 'like' || c.action === 'comment') p.likedBy.unshift(c.persona.id);
      if (c.action === 'view' || c.action === 'ignore') p.viewedBy.push(c.persona.id);
      if (c.action === 'comment') {
        p.comments.push({ id: id(), author: c.persona.id, text: c.text, at, likes: Math.floor(rand() * 4) });
        notify(s, { at, app: 'gram', title: `@${c.persona.handle}`, body: `commented: ${c.text.slice(0, 120)}`, postId });
      } else if (c.action === 'dm') {
        const t = threadFor(s, 'gram', [c.persona.id]);
        t.messages.push({ id: id(), from: c.persona.id, text: c.text, at });
        notify(s, { at, app: 'gram', title: `@${c.persona.handle}`, body: c.text.slice(0, 120), threadId: t.id });
      } else if (c.action === 'like') {
        notify(s, { at, app: 'gram', title: `@${c.persona.handle}`, body: 'liked your post', postId });
      }
      // Viewing and ignoring leave no trace on the post — but the story knows.
      event(s, {
        at, actor: c.persona.id, kind: c.action === 'comment' ? 'comment' : c.action === 'dm' ? 'dm' : c.action === 'like' ? 'like' : c.action === 'view' ? 'view' : 'ignore',
        summary: c.text ? `${summary}: "${c.text.slice(0, 180)}"` : summary,
        audience: c.action === 'comment' || c.action === 'like' ? 'followers' : [c.persona.id], postId,
      });
    }
    p.comments.sort((a, b) => a.at - b.at);
    return { state: s, result: undefined };
  });
}

export async function addComment(chatId: string, input: { postId: string; text: string; replyTo?: string }): Promise<PhoneState> {
  const ctx = await loadStoryContext(chatId);
  const text = str(input.text, 600);
  if (!text) throw new PhoneCameraError('Write something first.');
  const now = Date.now();
  const { state, target } = await withPhone(chatId, async (s) => {
    const p = s?.gram.posts.find((x) => x.id === input.postId);
    if (!s || !p) throw new PhoneCameraError('That post is gone.');
    const parent = input.replyTo ? p.comments.find((c) => c.id === input.replyTo) : undefined;
    const c: GramComment = { id: id(), author: 'me', text, at: now, likes: 0, replyTo: parent?.id };
    p.comments.push(c);
    const owner = p.author === 'me' ? 'their own' : `@${s.gram.personas.find((x) => x.id === p.author)?.handle ?? 'someone'}'s`;
    event(s, { at: now, actor: 'me', kind: 'comment', summary: `${s.owner.name} commented on ${owner} post: "${text.slice(0, 160)}"`, audience: 'followers', postId: p.id });
    // Replying to someone else's comment invites an answer; commenting into the void does not.
    const replyTarget = parent && parent.author !== 'me' ? parent.author : p.author !== 'me' ? p.author : undefined;
    return { state: s, result: { state: s, target: replyTarget } };
  });
  if (target) background('comment reply', async () => {
    const s = await loadPhone(chatId);
    const p = s?.gram.posts.find((x) => x.id === input.postId);
    const persona = s?.gram.personas.find((x) => x.id === target);
    if (!s || !p || !persona) return;
    const card = castCard(ctx, persona.characterId);
    const voice = card ? `${card.description} ${card.personality}`.replace(/\s+/g, ' ').slice(0, 800) : `${persona.vibe} (${persona.archetype})`;
    const out = await writeJson<{ text?: unknown }>(card ? ctx.settings.textConnection : route(ctx.settings, 'write').primary,
      commentReplyPrompt(ctx, s, p, { name: card?.name ?? `@${persona.handle}`, voice }, text), 'comment reply', 400);
    const reply = str(out.text, 600);
    if (!reply) return;
    const at = Date.now() + 20_000 + Math.random() * 180_000;
    await withPhone(chatId, async (st) => {
      const pp = st?.gram.posts.find((x) => x.id === input.postId);
      if (!st || !pp) return { state: null, result: undefined };
      pp.comments.push({ id: id(), author: persona.id, text: reply, at, likes: 0 });
      pp.comments.sort((a, b) => a.at - b.at);
      notify(st, { at, app: 'gram', title: `@${persona.handle}`, body: `replied: ${reply.slice(0, 120)}`, postId: pp.id });
      event(st, { at, actor: persona.id, kind: 'comment', summary: `@${persona.handle} replied to ${st.owner.name} under the post: "${reply.slice(0, 160)}"`, audience: 'followers', postId: pp.id });
      return { state: st, result: undefined };
    });
  });
  return state;
}

export async function sendDm(chatId: string, input: { personaId: string; text?: string; photo?: PhotoInput }): Promise<PhoneState> {
  const ctx = await loadStoryContext(chatId);
  const photo = input.photo ? await resolvePhoto(chatId, ctx, input.photo) : undefined;
  const text = str(input.text, 2000);
  if (!text && !photo) throw new PhoneCameraError('Nothing to send.');
  const now = Date.now();
  const { state, threadId } = await withPhone(chatId, async (s) => {
    const persona = s?.gram.personas.find((p) => p.id === input.personaId);
    if (!s || !persona) throw new PhoneCameraError('That account is gone.');
    const t = threadFor(s, 'gram', [persona.id]);
    t.messages.push({ id: id(), from: 'me', text: text || undefined, imageId: photo?.imageId, imageText: photo?.text, at: now });
    t.readUpTo = t.messages.length;
    event(s, { at: now, actor: 'me', kind: 'dm', summary: `${s.owner.name} DMed @${persona.handle}: "${(text || `a photo (${photo?.text})`).slice(0, 160)}"`, audience: [persona.id], threadId: t.id });
    return { state: s, result: { state: s, threadId: t.id } };
  });
  background('dm reply', async () => {
    const s = await loadPhone(chatId);
    const t = s?.threads.find((x) => x.id === threadId);
    const persona = s?.gram.personas.find((p) => p.id === input.personaId);
    if (!s || !t || !persona) return;
    const card = castCard(ctx, persona.characterId);
    const rel = card ? feeling(await relationToOwner(chatId, card, ctx.owner.name)) : undefined;
    const prompt = card
      ? castTextPrompt(ctx, s, t, card, { relation: rel, mood: 'reply', nameOf: (w) => nameOf(s, w) })
      : personaDmPrompt(ctx, s, t, persona, (w) => nameOf(s, w));
    const out = await writeJson<{ bubbles?: unknown[] }>(card ? ctx.settings.textConnection : route(ctx.settings, 'write').primary, prompt, 'dm reply', 500);
    const bubbles = (Array.isArray(out.bubbles) ? out.bubbles : []).map((b) => str(b, 1000)).filter(Boolean).slice(0, 3);
    if (!bubbles.length) return;
    await deliver(chatId, ctx, threadId, persona.id, card?.name ?? `@${persona.handle}`, bubbles, '', Date.now() + 8_000 + Math.random() * 120_000, Math.random);
  });
  return state;
}

/** Follow / unfollow someone, or remove / restore them as a follower. */
export async function setRelation(chatId: string, input: { personaId: string; iFollow?: boolean; followsMe?: boolean }): Promise<PhoneState> {
  const now = Date.now();
  return withPhone(chatId, async (s) => {
    const p = s?.gram.personas.find((x) => x.id === input.personaId);
    if (!s || !p) throw new PhoneCameraError('That account is gone.');
    if (typeof input.iFollow === 'boolean' && input.iFollow !== p.iFollow) {
      p.iFollow = input.iFollow;
      s.gram.account.following = Math.max(0, s.gram.account.following + (input.iFollow ? 1 : -1));
      event(s, { at: now, actor: 'me', kind: input.iFollow ? 'follow' : 'unfollow', summary: `${s.owner.name} ${input.iFollow ? 'followed' : 'unfollowed'} @${p.handle}${p.characterId ? ` (${p.displayName})` : ''} on Gram`, audience: [p.id] });
    }
    if (typeof input.followsMe === 'boolean' && input.followsMe !== p.followsMe) {
      p.followsMe = input.followsMe;
      s.gram.account.followers = Math.max(0, s.gram.account.followers + (input.followsMe ? 1 : -1));
      event(s, { at: now, actor: 'me', kind: input.followsMe ? 'follow' : 'unfollow', summary: input.followsMe
        ? `${s.owner.name} let @${p.handle}${p.characterId ? ` (${p.displayName})` : ''} follow them on Gram`
        : `${s.owner.name} removed @${p.handle}${p.characterId ? ` (${p.displayName})` : ''} from their Gram followers`, audience: [p.id] });
    }
    return { state: s, result: s };
  });
}

export async function updateAccount(chatId: string, patch: { bio?: string; displayName?: string; handle?: string; private?: boolean }): Promise<PhoneState> {
  return withPhone(chatId, async (s) => {
    if (!s) throw new PhoneCameraError('Set the phone up first.');
    const a = s.gram.account;
    if (typeof patch.bio === 'string') a.bio = patch.bio.slice(0, 150);
    if (typeof patch.displayName === 'string' && patch.displayName.trim()) a.displayName = patch.displayName.trim().slice(0, 40);
    if (typeof patch.handle === 'string') a.handle = sanitizeHandle(patch.handle, s.owner.name);
    if (typeof patch.private === 'boolean' && patch.private !== a.private) {
      a.private = patch.private;
      event(s, { at: Date.now(), actor: 'me', kind: 'post', summary: `${s.owner.name} made their Gram account ${a.private ? 'private' : 'public'}`, audience: 'public' });
    }
    return { state: s, result: s };
  });
}

export async function markRead(chatId: string, input: { threadId?: string; notifications?: boolean }): Promise<PhoneState> {
  const now = Date.now();
  return withPhone(chatId, async (s) => {
    if (!s) throw new PhoneCameraError('Set the phone up first.');
    if (input.threadId) {
      const t = s.threads.find((x) => x.id === input.threadId);
      if (t) t.readUpTo = t.messages.filter((m) => m.at <= now).length;
    }
    if (input.notifications) for (const n of s.notifications) if (n.at <= now) n.read = true;
    return { state: s, result: s };
  });
}

export async function patchPhoneSettings(chatId: string, patch: Partial<PhoneState['settings']>): Promise<PhoneState> {
  return withPhone(chatId, async (s) => {
    if (!s) throw new PhoneCameraError('Set the phone up first.');
    if (typeof patch.proactive === 'boolean') s.settings.proactive = patch.proactive;
    if (typeof patch.tellStory === 'boolean') s.settings.tellStory = patch.tellStory;
    return { state: s, result: s };
  });
}

/**
 * After a story turn: does anyone text the owner first?
 *
 * Rate-limited to one check every three minutes, needs the decision model
 * (an LLM call per turn would cost more than the feature is worth), and texts
 * at most one person per check.
 */
export async function pulse(chatId: string): Promise<{ texted?: string }> {
  const state = await loadPhone(chatId);
  if (!state || !state.settings.proactive) return {};
  const now = Date.now();
  if (state.pulseAt && now - state.pulseAt < 3 * 60_000) return {};
  await withPhone(chatId, async (s) => (s ? { state: { ...s, pulseAt: now }, result: undefined } : { state: null, result: undefined }));
  const ctx = await loadStoryContext(chatId);
  if (ctx.settings.decisionsEnabled !== true) return {};
  const contacts = state.contacts.filter((c) => c.characterId && castCard(ctx, c.characterId));
  const lastFrom = (cid: string) => {
    const at = state.threads.filter((t) => t.app === 'messages' && t.members.includes(cid))
      .flatMap((t) => t.messages.filter((m) => m.from === cid).map((m) => m.at)).sort((a, b) => b - a)[0];
    return at ? Math.round((now - at) / 60000) : undefined;
  };
  const briefs = await Promise.all(contacts.map(async (c) => {
    const card = castCard(ctx, c.characterId)!;
    return { id: c.id, name: card.name, essence: `${card.description} ${card.personality}`, feeling: feeling(await relationToOwner(chatId, card, ctx.owner.name)), lastTextAgoMin: lastFrom(c.id) };
  }));
  const pick = await decideWhoTextsFirst(ctx.settings, { ownerName: ctx.owner.name, cast: briefs, scene: ctx.transcript });
  // Even a confident yes is not a certainty: real people talk themselves out of it.
  if (!pick || Math.random() > pick.p) return {};
  const contact = state.contacts.find((c) => c.id === pick.id)!;
  const card = castCard(ctx, contact.characterId)!;
  const thread = await withPhone(chatId, async (s) => {
    if (!s) return { state: null, result: null };
    const t = threadFor(s, 'messages', [contact.id]);
    return { state: s, result: t };
  });
  if (!thread) return {};
  const fresh = (await loadPhone(chatId))!;
  const out = await writeJson<{ bubbles?: unknown[]; photo?: unknown }>(ctx.settings.textConnection,
    castTextPrompt(ctx, fresh, thread, card, { relation: briefs.find((b) => b.id === contact.id)?.feeling, mood: 'initiate', nameOf: (w) => nameOf(fresh, w) }), `${card.name} texts first`, 500);
  const bubbles = (Array.isArray(out.bubbles) ? out.bubbles : []).map((b) => str(b, 1000)).filter(Boolean).slice(0, 4);
  if (!bubbles.length) return {};
  await deliver(chatId, ctx, thread.id, contact.id, card.name, bubbles, str(out.photo, 300), now + 15_000 + Math.random() * 90_000, Math.random);
  return { texted: card.name };
}
