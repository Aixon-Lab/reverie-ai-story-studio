/**
 * Everything the assistant may look at, as a fixed list of read-only lookups.
 *
 * Nothing here writes, forms a memory, starts a world or takes a file path. The
 * user sees no more through the assistant than the app itself would show: a
 * phone reply still on its way, a stranger the player has not met and an API key
 * are all left out.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, CharacterCard, ChatMessage, ChatMeta, Group, Lorebook, Persona, Preset } from '../../shared/types';
import type { NovelProject } from '../../shared/novel';
import { parseSearch, scoreText, snippet, type AssistantStep, type LookRequest, type SearchQuery } from '../../shared/assistant';
import { bookToEntries } from '../../shared/codec/lorebook';
import { cardToAssistantMember, renderCastMember, stripImagePayloads } from '../../shared/engine/assistantContext';
import { composeBrainContext } from '../../shared/brain/compose';
import { cueFromContext, recall } from '../../shared/brain/retrieval';
import { viewPhone } from '../../shared/phone';
import { loadBrainIfExists } from '../brain/store';
import { loadPhone } from '../phone/store';
import { loadGroup, loadMessages } from '../routes/chats';
import { loadPersonas, loadSettings } from '../routes/library';
import { worldView } from '../routes/world';
import { listSkills } from '../skills/store';
import { DATA_DIR, dirs, listJsonFiles } from '../storage';

export interface Found { step: AssistantStep; text: string }

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const short = (id: string) => id.slice(0, 8);
const str = (v: unknown, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.floor(Number(v)) : undefined);
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

class NotFound extends Error {}

/** One request's view of the library. Files are read when first needed and kept only until the answer is done. */
export class Library {
  private kept = new Map<string, Promise<any>>();
  constructor(private openChatId?: string) {}
  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (!this.kept.has(key)) this.kept.set(key, load());
    return this.kept.get(key)!;
  }

  chats = () => this.once('chats', async () => (await listJsonFiles<ChatMeta>(dirs.chats))
    .filter((c) => c.id && (c.started !== false || c.id === this.openChatId)).sort((a, b) => b.updatedAt - a.updatedAt));
  cards = () => this.once('cards', () => listJsonFiles<CharacterCard>(dirs.characters));
  books = () => this.once('books', () => listJsonFiles<Lorebook>(dirs.lorebooks));
  novels = () => this.once('novels', async () => (await listJsonFiles<NovelProject>(dirs.novels)).filter((n) => n.id && Array.isArray(n.chapters)));
  groups = () => this.once('groups', () => listJsonFiles<Group>(dirs.groups));
  personas = () => this.once('personas', loadPersonas) as Promise<Persona[]>;
  skills = () => this.once('skills', listSkills);
  messages = (id: string) => this.once(`m:${id}`, () => loadMessages(id).catch(() => [] as ChatMessage[]));

  /** Models shorten and retitle; find what was meant, preferring the open chat among namesakes. */
  private pick<T extends { id: string }>(all: T[], ask: string, name: (t: T) => string, what: string): T {
    const q = ask.trim();
    const hit = all.find((x) => x.id === q)
      ?? (q.length >= 6 ? all.find((x) => x.id.startsWith(q)) : undefined)
      ?? all.find((x) => x.id === this.openChatId && same(name(x), q))
      ?? all.find((x) => same(name(x), q))
      ?? (q.length > 2 ? all.find((x) => name(x).toLowerCase().includes(q.toLowerCase())) : undefined);
    if (hit) return hit;
    throw new NotFound(`There is no ${what} called "${q}". ${all.length ? `There is: ${all.slice(0, 40).map(name).join(', ')}.` : `There are no ${what}s.`}`);
  }
  async chat(ask: unknown): Promise<ChatMeta> {
    const q = str(ask) || this.openChatId;
    if (!q) throw new NotFound('Say which chat. No chat is open.');
    return this.pick(await this.chats(), q, (c) => c.title, 'chat');
  }
  card = async (ask: unknown) => this.pick(await this.cards(), str(ask), (c) => c.name, 'character');
  book = async (ask: unknown) => this.pick(await this.books(), str(ask), (b) => b.name, 'lorebook');
  novel = async (ask: unknown) => this.pick(await this.novels(), str(ask), (n) => n.title, 'novel');
  skill = async (ask: unknown) => this.pick(await this.skills(), str(ask), (s) => s.name, 'skill');

  async cast(meta: ChatMeta): Promise<CharacterCard[]> {
    const ids = meta.groupId ? (await loadGroup(meta.groupId).catch(() => null))?.members ?? [] : meta.characterId ? [meta.characterId] : [];
    const cards = await this.cards();
    return ids.flatMap((id) => cards.find((c) => c.id === id) ?? []);
  }

  /** The few lines that tell the model what exists, so it knows what to ask for. */
  async contents(): Promise<string> {
    const [chats, cards, books, novels, personas, skills] = await Promise.all([this.chats(), this.cards(), this.books(), this.novels(), this.personas(), this.skills()]);
    const names = (list: string[], cap: number) => (list.length ? `${list.slice(0, cap).join(', ')}${list.length > cap ? `, and ${list.length - cap} more` : ''}` : 'none');
    const recent = await Promise.all(chats.slice(0, 12).map(async (c) => `- "${c.title}" (id ${short(c.id)}, with ${(await this.cast(c)).map((x) => x.name).join(', ') || 'no one'}, last used ${day(c.updatedAt)})`));
    return [
      `Chats: ${chats.length}. Most recent:`, ...recent,
      `Characters: ${names(cards.map((c) => c.name), 60)}`, `Personas: ${names(personas.map((p) => p.name), 30)}`,
      `Lorebooks: ${names(books.map((b) => b.name), 30)}`, `Novels: ${names(novels.map((n) => n.title), 20)}`,
      `Skills: ${names(skills.map((s) => s.name), 40)}`,
    ].join('\n');
  }
}

const line = (m: ChatMessage, n: number) => `#${n} ${m.speaker.displayName}${m.hiddenFromPrompt ? ' (hidden from the story)' : ''}: ${m.text}`;
const chatPath = (id: string) => `/chat/${encodeURIComponent(id)}`;

async function search(lib: Library, r: LookRequest): Promise<Found> {
  const query = str(r.query ?? r.for ?? r.text);
  if (!query) throw new NotFound('Say what to search for in "query".');
  const q = parseSearch(query);
  const where = str(r.in) || 'all';
  const only = str(r.chat) ? await lib.chat(r.chat) : null;
  const wants = (kind: string) => (only ? kind === 'chats' : where === 'all' || where.startsWith(kind.slice(0, 4)));
  const hits: { score: number; at: number; from: string; text: string }[] = [];
  const looked: string[] = [];
  const consider = (from: string, text: string | undefined, at = 0, boost = 0) => {
    const score = text ? scoreText(text, q) : 0;
    if (score) hits.push({ score: score + boost, at, from, text: snippet(stripImagePayloads(text!), q) });
  };

  if (wants('chats')) {
    const chats = only ? [only] : await lib.chats();
    let total = 0;
    for (let i = 0; i < chats.length; i += 8) {
      await Promise.all(chats.slice(i, i + 8).map(async (c) => {
        const messages = await lib.messages(c.id);
        total += messages.length;
        const mine: typeof hits = [];
        messages.forEach((m, n) => {
          const score = scoreText(m.text ?? '', q);
          if (score) mine.push({ score, at: m.ts, from: `chat "${c.title}" (id ${short(c.id)}) #${n + 1} ${m.speaker.displayName}`, text: snippet(stripImagePayloads(m.text), q) });
        });
        // One long chat about the subject must not hide every other chat that mentions it.
        hits.push(...mine.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, only ? 20 : 5));
        consider(`chat "${c.title}" (id ${short(c.id)}) summary and note`, [c.title, c.summary, c.authorsNote?.text, c.scenarioOverride].filter(Boolean).join('\n'), c.updatedAt);
      }));
    }
    looked.push(`${chats.length} chat${chats.length === 1 ? '' : 's'} (${total} messages)`);
  }
  if (wants('characters')) {
    const cards = await lib.cards();
    for (const c of cards) for (const part of renderCastMember(cardToAssistantMember(c)).split(/\n\n+/)) consider(`character ${c.name}`, part);
    for (const p of await lib.personas()) consider(`persona ${p.name}`, `${p.name}\n${p.description}`);
    looked.push(`${cards.length} characters`);
  }
  if (wants('lore')) {
    const books = [...await lib.books(), ...(await lib.cards()).filter((c) => c.character_book).map((c) => ({ name: `${c.name}'s own lore`, entries: bookToEntries(c.character_book!) }))];
    for (const b of books) for (const e of b.entries ?? []) consider(`lorebook ${b.name}: ${e.comment || e.key?.[0] || 'entry'}`, `${e.key?.join(', ') ?? ''}\n${e.content}`);
    looked.push(`${books.length} lorebooks`);
  }
  if (wants('novels')) {
    const novels = await lib.novels();
    for (const n of novels) {
      consider(`novel "${n.title}" description`, [n.description, n.themes, n.novelCanon].filter(Boolean).join('\n'));
      for (const ch of n.chapters) for (const part of `${ch.title}\n${ch.brief}\n\n${ch.text ?? ''}`.split(/\n\n+/)) consider(`novel "${n.title}" chapter ${ch.number}`, part);
    }
    looked.push(`${novels.length} novels`);
  }
  if (wants('skills')) {
    const skills = await lib.skills();
    for (const s of skills) consider(`skill ${s.name}`, `${s.name}\n${s.description ?? ''}\n${s.body}`);
    looked.push(`${skills.length} skills`);
  }

  hits.sort((a, b) => b.score - a.score || b.at - a.at);
  const top = hits.slice(0, 20);
  const label = `Searched ${only ? `“${only.title}”` : where === 'all' ? 'everything' : where} for “${query.slice(0, 60)}”`;
  return {
    step: { label },
    text: `Searched ${looked.join(', ')} for "${query}". ${hits.length ? `Best ${top.length} of ${hits.length} matches:` : 'Nothing matched. Other wording may still find it.'}\n${top.map((h) => `- [${h.from}] ${h.text}`).join('\n')}`,
  };
}

async function readChat(lib: Library, r: LookRequest): Promise<Found> {
  const meta = await lib.chat(r.chat ?? r.id ?? r.title);
  const messages = await lib.messages(meta.id);
  const around = num(r.around);
  let from = num(r.from) ?? (around ? around - 12 : messages.length - 39);
  let to = num(r.to) ?? (around ? around + 12 : num(r.from) ? from + 39 : messages.length);
  from = Math.max(1, from); to = Math.min(messages.length, to, from + 119);
  const cast = await lib.cast(meta);
  const head = [
    `Chat "${meta.title}" (id ${short(meta.id)}), with ${cast.map((c) => c.name).join(', ') || 'no one'}. ${messages.length} messages, last used ${day(meta.updatedAt)}.`,
    meta.summary && `Summary: ${meta.summary}`, meta.authorsNote?.text && `Author's note: ${meta.authorsNote.text}`,
    meta.scenarioOverride && `Scenario: ${meta.scenarioOverride}`,
  ].filter(Boolean).join('\n');
  return {
    step: { label: `Read “${meta.title}”${messages.length ? ` #${from}–${to}` : ''}`, to: chatPath(meta.id) },
    text: `${head}\n\nMessages ${from} to ${to}:\n${messages.slice(from - 1, to).map((m, i) => line(m, from + i)).join('\n\n')}`,
  };
}

async function readMemory(lib: Library, r: LookRequest): Promise<Found> {
  const meta = await lib.chat(r.chat);
  const cast = await lib.cast(meta);
  const wanted = str(r.character);
  const people = wanted ? cast.filter((c) => c.id === wanted || c.name.toLowerCase().includes(wanted.toLowerCase())) : cast;
  if (!people.length) throw new NotFound(`${wanted || 'Nobody'} is not in "${meta.title}". The cast is ${cast.map((c) => c.name).join(', ') || 'empty'}.`);
  const about = str(r.about);
  const recent = (await lib.messages(meta.id)).slice(-8).map((m) => `${m.speaker.displayName}: ${m.text}`).join('\n');
  const texts = await Promise.all(people.map(async (card) => {
    const brain = await loadBrainIfExists(meta.id, card.id);
    if (!brain) return `${card.name} has formed no memories in this chat yet.`;
    const actors = cast.map((c) => c.name);
    const cue = cueFromContext({ recentText: about || recent, actors, brain, extraKeywords: parseSearch(about).terms });
    const hits = recall(brain, cue, { mutate: false, limit: 40 }).hits;
    return `### ${card.name}\n${composeBrainContext(brain, hits, { budget: 2200, now: Date.now(), presentActors: actors.filter((n) => n !== card.name), withHeader: false }).text || 'Nothing comes to mind about that.'}`;
  }));
  return {
    step: { label: `Looked into ${people.map((p) => p.name).join(' and ')}’s mind`, to: `/mind/${encodeURIComponent(meta.id)}${people.length === 1 ? `/${encodeURIComponent(people[0].id)}` : ''}` },
    text: `Memory and inner state in "${meta.title}"${about ? `, about "${about}"` : ''}:\n${texts.join('\n\n')}`,
  };
}

export async function worldText(chatId: string, spoilers = false): Promise<string> {
  const w = await worldView(chatId, spoilers);
  if (!w.exists) return '';
  return [
    `World time: ${w.when}, ${w.time}. Place: ${w.place || 'not set'}.`,
    `People: ${w.people.map((p) => `${p.name} (${[p.role, p.here && 'here now', p.doing, p.want && `wants ${p.want}`, p.secret && `secret: ${p.secret}`].filter(Boolean).join('; ')})`).join(', ') || 'none met yet'}`,
    w.events.length ? `Events, newest first:\n${w.events.slice(0, 40).map((e) => `- ${e.when}: ${e.what}${e.hidden ? ' (the player does not know)' : ''}`).join('\n')}` : '',
    spoilers && w.threads.length ? `Under way: ${w.threads.map((t) => `${t.title} (${t.status}): ${t.truth}`).join(' | ')}` : w.openThreads ? `${w.openThreads} hidden thing${w.openThreads > 1 ? 's are' : ' is'} under way. What they are is a spoiler; look again with "spoilers": true only if the user asks to know.` : '',
    w.destinies.length ? `Destinies the user set: ${w.destinies.map((d) => `${d.text} (${d.stageLabel})`).join(' | ')}` : '',
  ].filter(Boolean).join('\n');
}

export async function phoneText(chatId: string): Promise<string> {
  const stored = await loadPhone(chatId);
  if (!stored) return '';
  const p = viewPhone(stored, Date.now());
  const names = new Map<string, string>([['me', p.owner.name], ...p.contacts.map((c) => [c.id, c.name] as const), ...p.gram.personas.map((x) => [x.id, `@${x.handle}`] as const)]);
  const who = (id: string) => names.get(id) ?? 'someone';
  const photo = (t?: string) => (t ? ` [photo: ${t.replace(/\s+/g, ' ').slice(0, 500)}]` : '');
  return [
    `${p.owner.name}'s phone. Contacts: ${p.contacts.filter((c) => !c.inactive).map((c) => (c.note ? `${c.name} (${c.note})` : c.name)).join(', ') || 'none'}.`,
    ...p.threads.filter((t) => t.messages.length).map((t) => `${t.app === 'gram' ? 'Gram messages' : 'Messages'} with ${t.members.map(who).join(', ')}:\n${t.messages.slice(-25).map((m) => `- ${who(m.from)}: ${m.text ?? ''}${photo(m.imageText)}`).join('\n')}`),
    `Gram account @${p.gram.account.handle}, ${p.gram.account.followers} followers.`,
    ...p.gram.posts.slice(0, 12).map((x) => `- ${x.kind ?? 'post'} by ${who(x.author)}: ${x.caption || '(no caption)'}${photo(x.imageText)} ${x.likes} likes.${x.comments.slice(-8).map((c) => ` ${who(c.author)}: "${c.text}"`).join('')}`),
  ].join('\n');
}

export async function novelText(novel: NovelProject, chapter?: number): Promise<string> {
  const ch = chapter ? novel.chapters.find((c) => c.number === chapter) : undefined;
  return [
    `Novel "${novel.title}"${novel.author ? ` by ${novel.author}` : ''}. ${novel.genre} ${novel.pointOfView} ${novel.tense}`.trim(),
    novel.description, novel.tone && `Tone: ${novel.tone}`, novel.styleGuide && `Style: ${novel.styleGuide}`, novel.instructions && `Instructions: ${novel.instructions}`,
    ch ? `Chapter ${ch.number}, ${ch.title} (${ch.status}).\nBrief: ${ch.brief}\n\n${ch.text || '(not written yet)'}`
      : `Chapters:\n${novel.chapters.map((c) => `${c.number}. ${c.title} (${c.status}): ${c.summary || c.brief}`).join('\n')}\n\nCanon so far: ${novel.novelCanon || novel.sourceCanon || 'none'}`,
  ].filter(Boolean).join('\n');
}

const PRIVATE = /key|token|secret|passw|credential|auth/i;
/** Settings as shown in the app. Anything named like a credential is dropped, and so is anything hiding in an address. */
export function plainSettings(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice(0, 30).map(plainSettings);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !PRIVATE.test(k)).map(([k, v]) => [k, plainSettings(v)]));
  if (typeof value === 'string') {
    return value.slice(0, 400).replace(/\bhttps?:\/\/[^\s"]+/gi, (u) => { try { return new URL(u).origin; } catch { return '[address]'; } })
      .replace(/\b(?:sk|pk|key|AIza)[-_A-Za-z0-9]{16,}/g, '[hidden]');
  }
  return value;
}

async function readSettings(): Promise<Found> {
  const settings = await loadSettings() as AppSettings;
  const presets = await listJsonFiles<Preset>(dirs.presets);
  const preset = presets.find((p) => p.id === settings.activePresetId);
  const samplers = preset && Object.fromEntries(Object.entries(preset).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean'));
  return {
    step: { label: 'Checked your settings' },
    text: `Settings (API keys are never readable from here):\n${JSON.stringify(plainSettings(settings))}\nActive preset "${preset?.name ?? 'default'}": ${JSON.stringify(samplers ?? {})}\nAll presets: ${presets.map((p) => p.name).join(', ')}`,
  };
}

async function readGuide(r: LookRequest): Promise<Found> {
  const text = await fs.readFile(path.join(DATA_DIR, '..', 'README.md'), 'utf8').catch(() => '');
  const about = str(r.about ?? r.query);
  const q: SearchQuery = parseSearch(about);
  const parts = text.split(/\n(?=#{2,3} )/);
  const best = about ? parts.map((p) => ({ p, s: scoreText(p, q) })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.p) : [];
  return { step: { label: 'Checked the guide' }, text: (best.length ? best : parts).join('\n') || 'The guide is not available.' };
}

/** `do` name → what it needs, as the model is told. */
export const LOOKUPS = `{"do":"search","query":"words to find"}   every chat, character, lorebook, novel and skill. Narrow with "in":"chats"|"characters"|"lore"|"novels"|"skills", or "chat":"id or title" for one chat
{"do":"chats"}   every chat with its cast, date and summary
{"do":"chat","chat":"id or title"}   its latest messages. Add "around":42, or "from":1,"to":60, for other parts
{"do":"character","name":"..."}   a full character sheet
{"do":"memory","chat":"id or title","character":"...","about":"..."}   what a character remembers and feels
{"do":"world","chat":"id or title"}   the living world: time, place, people, events
{"do":"phone","chat":"id or title"}   the in-story phone: messages, Gram, photos
{"do":"lorebook","name":"..."}
{"do":"novel","title":"...","chapter":2}   leave out "chapter" for the outline
{"do":"skill","name":"..."}
{"do":"settings"}   models, preset, sampler values and switches
{"do":"guide","about":"..."}   how to use Reverie itself`;

/** Answer one lookup. A request that cannot be met is an answer too, so the model can try another way. */
export async function look(lib: Library, r: LookRequest): Promise<Found> {
  try {
    switch (r.do) {
      case 'search': return await search(lib, r);
      case 'chat': return await readChat(lib, r);
      case 'memory': return await readMemory(lib, r);
      case 'settings': return await readSettings();
      case 'guide': return await readGuide(r);
      case 'chats': {
        const chats = await lib.chats();
        const rows = await Promise.all(chats.slice(0, 150).map(async (c) => `- "${c.title}" (id ${short(c.id)}) with ${(await lib.cast(c)).map((x) => x.name).join(', ') || 'no one'}, ${day(c.updatedAt)}${c.summary ? `: ${c.summary.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`));
        return { step: { label: `Listed your ${chats.length} chats` }, text: `${chats.length} chats, newest first:\n${rows.join('\n')}` };
      }
      case 'character': {
        const ask = r.name ?? r.character ?? r.id;
        const persona = (await lib.personas()).find((p) => same(p.name, str(ask)));
        const card = await lib.card(ask).catch((e) => { if (persona) return null; throw e; });
        return card
          ? { step: { label: `Read ${card.name}’s sheet`, to: `/creator/${encodeURIComponent(card.id)}` }, text: renderCastMember(cardToAssistantMember(card)) }
          : { step: { label: `Read the persona ${persona!.name}` }, text: `Persona ${persona!.name}: ${persona!.description}` };
      }
      case 'world': {
        const c = await lib.chat(r.chat);
        return { step: { label: `Checked the world of “${c.title}”`, to: chatPath(c.id) }, text: await worldText(c.id, r.spoilers === true) || `"${c.title}" has no living world.` };
      }
      case 'phone': {
        const c = await lib.chat(r.chat);
        return { step: { label: `Checked the phone in “${c.title}”`, to: chatPath(c.id) }, text: await phoneText(c.id) || `No phone has been set up in "${c.title}".` };
      }
      case 'lorebook': {
        const b = await lib.book(r.name ?? r.id);
        return { step: { label: `Read the lorebook ${b.name}` }, text: `Lorebook ${b.name}:\n${(b.entries ?? []).map((e) => `- ${e.comment || e.key.join(', ')}${e.disable ? ' (off)' : ''}: ${e.content}`).join('\n')}` };
      }
      case 'novel': {
        const n = await lib.novel(r.title ?? r.name ?? r.id);
        return { step: { label: `Read the novel “${n.title}”`, to: `/novels/${encodeURIComponent(n.id)}` }, text: await novelText(n, num(r.chapter)) };
      }
      case 'skill': {
        const s = await lib.skill(r.name ?? r.id);
        return { step: { label: `Read the skill ${s.name}`, to: '/skills' }, text: `Skill ${s.name}: ${s.description ?? ''}\n${s.body}` };
      }
      default: return { step: { label: 'Looked for something Reverie does not have' }, text: `There is no lookup called "${str(r.do, 40)}".` };
    }
  } catch (err: any) {
    if (!(err instanceof NotFound)) console.error('[assistant] lookup failed:', r.do, err?.message);
    return { step: { label: `Could not find ${str(r.name ?? r.chat ?? r.title ?? r.character, 60) || 'that'}` }, text: err instanceof NotFound ? err.message : 'That could not be read just now.' };
  }
}
