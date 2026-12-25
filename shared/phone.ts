/**
 * The in-story phone: one device, owned by the human's character, scoped to one
 * conversation. It holds a contact list, message threads and "Gram" (a photo
 * social network) whose followers are small AI personas.
 *
 * Everything here is pure: types, who-can-see-what, the crowd model and the
 * block that tells the roleplay what happened on the phone. Model calls live in
 * `server/phone/`.
 *
 * ## The perspective rule
 *
 * The phone runs beside the story, so the story has to know about it — but each
 * character may only know what they could plausibly have seen. A character
 * learns a text only if they are in that thread, sees a post only if it is
 * public or they follow the account, and never sees anyone else's DMs. This is
 * the same rule the Character Brain uses for memory, applied to a screen.
 */

import type { PhoneSettings } from './types';

/**
 * Camera defaults. gpt-image-1-mini is the cheapest GPT Image model and one
 * OpenAI lists as zero-data-retention eligible for /v1/images; the OpenRouter
 * fallback is a model OpenRouter's own ZDR inventory lists.
 */
export const DEFAULT_PHONE_SETTINGS: PhoneSettings = {
  camera: 'openai', openaiModel: 'gpt-image-1-mini', openaiZdrConfirmed: false,
  openrouterModel: 'google/gemini-2.5-flash-image', quality: 'low',
};

export type GramArchetype =
  /** Real-life friend or acquaintance: warm, in-jokes, protective. */
  | 'friend'
  /** Fan / admirer: compliments, heart-eyes, asks questions. */
  | 'admirer'
  /** Openly flirtatious or thirsty. */
  | 'thirsty'
  /** Unsettling: over-familiar, persistent, boundary-pushing. */
  | 'creep'
  /** Critic, hater or bitter ex-friend. */
  | 'hater'
  /** Provocateur who wants a reaction. */
  | 'troll'
  /** Neutral acquaintance, colleague, classmate, relative. */
  | 'acquaintance'
  /** Brand, promo or spam account. */
  | 'spam';

export const GRAM_ARCHETYPES: GramArchetype[] = ['friend', 'admirer', 'thirsty', 'creep', 'hater', 'troll', 'acquaintance', 'spam'];

export interface GramPersona {
  id: string;
  handle: string;
  displayName: string;
  archetype: GramArchetype;
  /** One or two lines: who they are and how they talk. Written by the model. */
  vibe: string;
  bio: string;
  /** A cast member's own account. Their voice comes from the card, not `vibe`. */
  characterId?: string;
  followsMe: boolean;
  iFollow: boolean;
  /** Generated monogram colour; personas have no photos of their own. */
  hue: number;
  followers: number;
  /** Left the current cast; their saved conversation remains, but they do not act. */
  inactive?: boolean;
  blocked?: boolean;
}

export interface GramComment {
  id: string;
  author: 'me' | string;
  text: string;
  at: number;
  likes: number;
  replyTo?: string;
}

export interface GramPost {
  id: string;
  author: 'me' | string;
  imageId?: string;
  /**
   * What the picture shows, in words. Every reaction is written from this, so
   * the image itself never has to reach a text model — generated images carry
   * their prompt, uploads are described on-device.
   */
  imageText: string;
  caption: string;
  at: number;
  /** Final like count. Likes arrive between likesFrom and likesTo; the UI interpolates. */
  likes: number;
  likesFrom?: number;
  likesTo?: number;
  /** Personas (and cast) who liked it, newest first; the rest are anonymous. */
  likedBy: string[];
  /** Cast who opened it and moved on — the story knows; the post does not show it. */
  viewedBy: string[];
  comments: GramComment[];
  likedByMe?: boolean;
  savedByMe?: boolean;
  /** Real local video for a reel; videos never go to a cloud vision service. */
  videoId?: string;
  kind?: 'post' | 'story' | 'reel';
  expiresAt?: number;
  /** Delivery time of each named like, independent of the interpolated count. */
  likeTimes?: Record<string, number>;
  /** Read off the picture and caption by the decision model, 0 (mild) … 4 (very provocative). */
  heat?: number;
}

export type PhoneSender = 'me' | string;

export interface PhoneMessage {
  id: string;
  from: PhoneSender;
  text?: string;
  imageId?: string;
  imageText?: string;
  at: number;
  postId?: string;
}

export interface PhoneThread {
  id: string;
  app: 'messages' | 'gram';
  /** Contact ids (Messages) or persona ids (Gram DMs). Never includes 'me'. */
  members: string[];
  title?: string;
  messages: PhoneMessage[];
  /** Index of the first message the owner has not opened. */
  readUpTo: number;
  /** Members who saw the latest message and chose not to answer (yet). */
  leftOnRead?: string[];
  readReceipts?: { member: string; at: number; messageId: string }[];
  needsReply?: string;
  processedReply?: string;
}

export interface PhoneContact {
  id: string;
  name: string;
  characterId?: string;
  /** e.g. "Mum", "Work", set by the model from the story. */
  note?: string;
  inactive?: boolean;
}

export interface PhoneEvent {
  id: string;
  at: number;
  actor: 'me' | string;
  kind: 'text' | 'post' | 'comment' | 'like' | 'view' | 'dm' | 'follow' | 'unfollow' | 'ignore';
  /** Plain past-tense line for the story, e.g. "Theo liked your post without commenting". */
  summary: string;
  /** Who can know this happened (contact/persona ids, or 'public'). */
  audience: string[] | 'public' | 'followers';
  threadId?: string;
  postId?: string;
  /** Everything the shared photo shows, when this event shared one. `summary` holds only its first line. */
  photo?: string;
}

export interface PhoneNotification {
  id: string;
  at: number;
  app: 'messages' | 'gram';
  title: string;
  body: string;
  threadId?: string;
  postId?: string;
  read: boolean;
}

export interface GramAccount {
  handle: string;
  displayName: string;
  bio: string;
  private: boolean;
  /** Headline counts. The named personas are the visible slice of them. */
  followers: number;
  following: number;
  avatarImageId?: string;
}

export interface PhoneState {
  version: 1;
  chatId: string;
  createdAt: number;
  instanceId?: string;
  owner: { name: string; characterId?: string; appearance: string };
  contacts: PhoneContact[];
  threads: PhoneThread[];
  gram: { account: GramAccount; personas: GramPersona[]; posts: GramPost[] };
  notifications: PhoneNotification[];
  events: PhoneEvent[];
  /** Photos taken or received, newest first. */
  gallery: PhoneGalleryItem[];
  /** Last time the cast were asked whether anyone texts first. */
  pulseAt?: number;
  feedAt?: number;
  storyCursor?: string;
  storyActions?: Record<string, { revision: number; postIds: string[]; messageIds: string[]; eventIds: string[] }>;
  /** Saved devices when the human changes which character they are playing. */
  ownerDevices?: Record<string, Omit<PhoneState, 'ownerDevices'>>;
  /** Every unnamed follower has a deterministic, persistent persona in this population. */
  population?: { seed: string; followers: number; following: number; setting: string };
  settings: {
    /** Cast members text first when the story gives them reason to. */
    proactive: boolean;
    /** Feed phone activity to the roleplay prompt. */
    tellStory: boolean;
  };
}

export interface PhoneGalleryItem {
  imageId: string;
  text: string;
  at: number;
  /** A photo that exists only as words: `imageId` names it, but there is no picture file. */
  described?: boolean;
}

/** Longest full description of one photo. */
export const PHOTO_WORDS_MAX = 2400;

/**
 * A photo in one line. Described photos open with a sentence that stands on
 * its own, so lists, notifications and event lines can use just that.
 */
export function photoLine(text: string, max = 200): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const first = /^.{20,}?[.!?]["'\u201D\u2019)]?(?=\s|$)/.exec(t)?.[0] ?? t;
  if (first.length <= max) return first;
  return `${first.slice(0, max - 1).replace(/\s+\S*$/, '')}\u2026`;
}

/** Cap stored history so a long story cannot grow the phone file without bound. */
export const PHONE_LIMITS = { events: 200, notifications: 80, messagesPerThread: 400, posts: 120, commentsPerPost: 80, gallery: 120 };

export function trimPhone(state: PhoneState): PhoneState {
  state.events = state.events.slice(-PHONE_LIMITS.events);
  state.notifications = state.notifications.slice(-PHONE_LIMITS.notifications);
  for (const t of state.threads) {
    const drop = Math.max(0, t.messages.length - PHONE_LIMITS.messagesPerThread);
    if (drop) { t.messages = t.messages.slice(drop); t.readUpTo = Math.max(0, t.readUpTo - drop); }
  }
  state.gram.posts = state.gram.posts.slice(0, PHONE_LIMITS.posts);
  for (const p of state.gram.posts) p.comments = p.comments.slice(-PHONE_LIMITS.commentsPerPost);
  state.gallery = state.gallery.slice(0, PHONE_LIMITS.gallery);
  return state;
}

// ---------- perspective ----------

/** Ids that stand for one cast member on the phone: their contact and their Gram persona. */
export function idsForCharacter(state: PhoneState, characterId: string): Set<string> {
  const ids = new Set<string>();
  for (const c of state.contacts) if (c.characterId === characterId) ids.add(c.id);
  for (const p of state.gram.personas) if (p.characterId === characterId) ids.add(p.id);
  return ids;
}

/**
 * Could this viewer know the event happened?
 *
 * `viewer` null is the narrator, who sees the owner's screen — which is exactly
 * what the human sees, so nothing is hidden from it.
 */
export function canSee(state: PhoneState, event: PhoneEvent, viewerIds: Set<string> | null): boolean {
  if (!viewerIds) return true;
  if ([...viewerIds].includes(event.actor)) return true;
  if (event.audience === 'public') return true;
  if (event.audience === 'followers') {
    if (!state.gram.account.private) return true;
    return state.gram.personas.some((p) => viewerIds.has(p.id) && p.followsMe);
  }
  return event.audience.some((id) => viewerIds.has(id));
}

function ago(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/**
 * The block the roleplay reads: what happened on the phone that *this* speaker
 * could know about, newest last.
 *
 * Phrased as evidence, never as instruction: the scene decides whether anyone
 * brings it up. A character who liked a post and said nothing may still be
 * thinking about it — or may not.
 */
export function composePhoneContext(state: PhoneState | null, opts: {
  speakerCharacterId?: string | null;
  speakerName: string;
  now: number;
  maxEvents?: number;
  maxChars?: number;
}): string {
  if (!state || !state.settings.tellStory || !state.events.length) return '';
  const viewer = opts.speakerCharacterId ? idsForCharacter(state, opts.speakerCharacterId) : null;
  const known = state.events
    .filter((e) => e.at <= opts.now && opts.now - e.at < 3 * 864e5)
    .filter((e) => canSee(state, e, viewer));
  const visible = known.slice(-(opts.maxEvents ?? 10));
  if (!visible.length) return '';
  const owner = state.owner.name;
  // Preserve whole event statements; cutting a sentence could discard a negation.
  const lines: string[] = [];
  let used = 0;
  for (const e of visible.slice().reverse()) {
    const line = `- (${ago(opts.now - e.at)}) ${e.summary}`;
    if (used + line.length > (opts.maxChars ?? 2600)) continue;
    lines.unshift(line); used += line.length;
  }
  if (!lines.length) return '';
  // The latest photo in full, looked up past the event cap: a busy comment
  // section must not push out the picture everyone is commenting on. Someone who
  // left the notification unopened never saw it.
  const unopened = new Set(viewer ? known.filter((e) => e.kind === 'ignore' && e.postId && viewer.has(e.actor)).map((e) => e.postId) : []);
  const photo = known.findLast((e) => e.photo && !(e.postId && unopened.has(e.postId)));
  if (photo) lines.push(`What the latest photo shows (${ago(opts.now - photo.at)}, ${photo.summary.split(':')[0]}): ${photo.photo}`);
  return [
    `[Phone activity — things ${viewer ? `${opts.speakerName} could know about` : 'visible on ' + owner + "'s phone"}. Real events in the story world, happening alongside the scene.]`,
    ...lines,
    `Treat these as things that genuinely happened on phones${viewer ? ` that ${opts.speakerName} saw` : ''}. React only if it fits the moment — people often notice and say nothing. Never reveal messages or posts this character could not have seen.`,
  ].join('\n');
}

// ---------- the crowd ----------

/** Deterministic PRNG so a post's crowd is reproducible from its id in tests. */
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * How likely each kind of follower is to engage with a post, by heat.
 *
 * Deliberately not a formula for "how people react": it is a weighting the
 * model writes *within*. Provocative posts pull more thirsty and creepy
 * attention and more criticism; mild ones are mostly friends and admirers.
 * Spam shows up regardless, as it does.
 */
export function archetypeWeights(heat: number): Record<GramArchetype, number> {
  const h = Math.max(0, Math.min(4, heat)) / 4;
  return {
    friend: 1.2 - h * 0.5,
    admirer: 1 + h * 0.3,
    thirsty: 0.15 + h * 1.6,
    creep: 0.05 + h * 0.9,
    hater: 0.25 + h * 0.6,
    troll: 0.15 + h * 0.4,
    acquaintance: 0.8 - h * 0.4,
    spam: 0.3,
  };
}

export interface CrowdPlan {
  likes: number;
  commenters: string[];
  dmers: string[];
  likers: string[];
}

/**
 * Who in the crowd engages with a post, and how much.
 *
 * Volume scales with follower count and heat with heavy-tailed noise — most
 * posts do a little, a few blow up. A private account's reach is its followers
 * only; a public one also draws strangers (the personas who do not follow).
 */
export function planCrowd(state: PhoneState, post: GramPost, heat: number, rand: () => number): CrowdPlan {
  const acct = state.gram.account;
  const h = Math.max(0, Math.min(4, heat));
  const crowd = state.gram.personas.filter((p) => !p.characterId && (p.followsMe || !acct.private));
  const weights = archetypeWeights(h);
  const reach = Math.max(8, acct.followers);
  const viral = rand() < 0.08 + h * 0.03 ? 2 + rand() * 3 : 1;
  const likes = Math.round(reach * (0.04 + h * 0.035) * (0.5 + rand()) * viral) + (rand() < 0.5 ? 1 : 0);
  const pick = (n: number, pool: GramPersona[], bias = 1) => {
    const chosen: string[] = [];
    const left = pool.slice();
    while (chosen.length < n && left.length) {
      const total = left.reduce((s, p) => s + weights[p.archetype] * (p.followsMe ? 1.4 : 1) * bias, 0);
      let r = rand() * total;
      let i = 0;
      for (; i < left.length - 1; i++) { r -= weights[left[i].archetype] * (left[i].followsMe ? 1.4 : 1) * bias; if (r <= 0) break; }
      chosen.push(left[i].id);
      left.splice(i, 1);
    }
    return chosen;
  };
  const commentCount = Math.min(crowd.length, Math.round((2 + h * 1.6) * (0.6 + rand() * 0.9) * Math.min(2, viral)));
  const commenters = pick(commentCount, crowd);
  // DMs come disproportionately from the thirsty and the creepy, and from people
  // who would rather not be seen commenting.
  const dmPool = crowd.filter((p) => !commenters.includes(p.id) && ['thirsty', 'creep', 'admirer', 'friend', 'hater'].includes(p.archetype));
  const dmers = pick(Math.min(dmPool.length, Math.round(h * 0.7 + rand() * (1 + h * 0.5))), dmPool);
  const likers = pick(Math.min(crowd.length, Math.max(commenters.length, Math.round(likes / 6))), crowd)
    .filter((id) => !commenters.includes(id) || rand() < 0.7);
  return { likes: Math.max(likes, likers.length), commenters, dmers, likers };
}

/** Spread arrivals over the next minutes so reactions trickle in like they do. */
export function arrivalTimes(count: number, now: number, rand: () => number, spanMs = 6 * 60_000): number[] {
  return Array.from({ length: count }, () => now + Math.round(4000 + Math.pow(rand(), 1.8) * spanMs)).sort((a, b) => a - b);
}

export function emptyPhone(chatId: string, owner: PhoneState['owner'], now: number): PhoneState {
  return {
    version: 1, chatId, createdAt: now, owner, contacts: [], threads: [],
    gram: { account: { handle: '', displayName: owner.name, bio: '', private: false, followers: 0, following: 0 }, personas: [], posts: [] },
    notifications: [], events: [], gallery: [], settings: { proactive: true, tellStory: true },
  };
}

/** A safe Gram handle: lowercase, [a-z0-9._], 3–24 chars. */
export function sanitizeHandle(raw: string, fallback = 'user'): string {
  const h = String(raw ?? '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9._]/g, '').slice(0, 24);
  return h.length >= 3 ? h : `${fallback.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'user'}${Math.floor(Math.random() * 900 + 100)}`;
}

// ---------- what the owner can see right now ----------

export interface PhoneView extends PhoneState {
  /** Thread id → member ids currently typing (their next message is moments away). */
  typing: Record<string, string[]>;
  unread: { messages: number; gram: number; notifications: number };
  now: number;
}

/**
 * The phone as of `now`.
 *
 * Replies and reactions are stored with future timestamps so they can arrive
 * over time; nothing from the future leaves the server, so the client cannot
 * spoil what someone is about to say. Likes interpolate between their window.
 */
export function viewPhone(state: PhoneState, now: number): PhoneView {
  const typing: Record<string, string[]> = {};
  const threads = state.threads.map((t) => {
    const next = t.messages.find((m) => m.at > now && m.from !== 'me');
    if (next && next.at - now < 25_000) typing[t.id] = [next.from];
    const lastSent = t.messages.filter(m => m.from === 'me' && m.at <= now).at(-1)?.id;
    const receipts = t.readReceipts?.filter(r => r.at <= now && r.messageId === lastSent) ?? [];
    const { needsReply: _pending, processedReply: _processed, ...visible } = t;
    return { ...visible, messages: t.messages.filter((m) => m.at <= now), readReceipts: receipts,
      leftOnRead: t.readReceipts ? receipts.map(r => r.member) : t.leftOnRead };
  });
  const posts = state.gram.posts.filter(p => p.at <= now && (!p.expiresAt || p.expiresAt > now)).map((p) => {
    let likes = p.likes;
    if (p.likesFrom && p.likesTo && now < p.likesTo) {
      const f = Math.max(0, Math.min(1, (now - p.likesFrom) / (p.likesTo - p.likesFrom)));
      likes = Math.round(p.likes * Math.sqrt(f));
    }
    const { likeTimes: _times, ...visible } = p;
    return { ...visible, likes: likes + (p.likedByMe ? 1 : 0), viewedBy: [], comments: p.comments.filter((c) => c.at <= now),
      likedBy: p.likeTimes ? p.likedBy.filter(id => (p.likeTimes![id] ?? Infinity) <= now)
        : p.likedBy.slice(0, Math.max(0, Math.round(p.likedBy.length * (likes / Math.max(1, p.likes))))) };
  });
  const notifications = state.notifications.filter((n) => n.at <= now);
  const unreadIn = (app: PhoneThread['app']) => threads.filter((t) => t.app === app).reduce((n, t) => n + Math.max(0, t.messages.length - t.readUpTo), 0);
  const { ownerDevices: _devices, population: _population, storyCursor: _cursor, storyActions: _sources, ...visibleState } = state;
  return {
    ...visibleState, gallery: state.gallery.filter(g => g.at <= now), threads, gram: { ...state.gram, posts }, notifications,
    events: state.events.filter((e) => e.at <= now), typing, now,
    unread: { messages: unreadIn('messages'), gram: unreadIn('gram'), notifications: notifications.filter((n) => !n.read).length },
  };
}
