/** Folding ticks into a world, and finding which tick the transcript is really at. */
import type { ChatMessage } from '../types';
import type {
  WorldAnchor, WorldFile, WorldPatch, WorldState, WorldTick,
} from './types';

type Msg = Pick<ChatMessage, 'id' | 'text' | 'hiddenFromPrompt' | 'extra'>;

const MAX_EVENTS = 160;
const MAX_CUES = 12;
const MAX_PEOPLE = 40;
const MAX_PLANTS = 40;
/** Ticks kept before the oldest are folded into the base. */
export const MAX_TICKS = 300;

export function emptyWorldState(): WorldState {
  return {
    clock: 18 * 60, place: '', present: [], people: {}, events: [], threads: [], plants: [], cues: [],
    fates: {}, pulse: { tension: 3, open: true, lull: 0, rest: 1 }, seq: 0,
  };
}

/** FNV-1a. Change detection only. */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** A person who did not say otherwise is not a memory: hidden turns are not read. */
export const readable = <T extends Msg>(messages: T[]): T[] => messages.filter((m) => !m.hiddenFromPrompt && !!m.text?.trim());

const windowHash = (msgs: Msg[]) => hashText(msgs.map((m) => `${m.id}\u0000${m.text}`).join('\u0001'));

/**
 * Anchor for a pass reading everything after `parent` through the last message.
 * The last message is always covered, so an empty window still notices a rewrite.
 */
export function makeAnchor(messages: Msg[], parent: WorldTick | null): WorldAnchor | null {
  const visible = readable(messages);
  const last = visible.at(-1);
  if (!last) return null;
  const from = parent ? visible.findIndex((m) => m.id === parent.anchor.messageId) + 1 : 0;
  const win = visible.slice(Math.min(from, visible.length - 1)).slice(-60);
  return { messageId: last.id, window: win.map((m) => m.id), hash: windowHash(win) };
}

/**
 * The tick this transcript is at: the furthest one whose anchor is still here
 * and whose own window still reads as it did.
 *
 * Only the candidate's own window is checked, not its ancestors'. Fixing a typo
 * far back must not erase months of story, while swiping the newest reply must
 * undo whatever the world made of the rejected one.
 */
export function headTick(file: Pick<WorldFile, 'ticks'>, messages: Msg[]): WorldTick | null {
  const visible = readable(messages);
  const at = new Map(visible.map((m, i) => [m.id, i]));
  const byId = new Map(visible.map((m) => [m.id, m]));
  let best: WorldTick | null = null;
  let bestPos = -1;
  for (const tick of file.ticks) {
    // Taking back the scene a time skip opened on takes back the skip.
    const opening = tick.kind === 'skip' && tick.patch.cues?.find((c) => c.kind === 'opening');
    const after = visible[(at.get(tick.anchor.messageId) ?? -2) + 1];
    if (opening && after && after.extra?.world?.cueId !== opening.id) continue;
    const pos = at.get(tick.anchor.messageId);
    if (pos === undefined || pos < bestPos) continue;
    const win = tick.anchor.window.map((id) => byId.get(id));
    if (win.some((m) => !m) || windowHash(win as Msg[]) !== tick.anchor.hash) continue;
    // Later ticks at the same spot (a time skip, an edit) win: file order is creation order.
    best = tick;
    bestPos = pos;
  }
  return best;
}

export function chainTo(file: Pick<WorldFile, 'ticks'>, head: WorldTick | null): WorldTick[] {
  const byId = new Map(file.ticks.map((t) => [t.id, t]));
  const chain: WorldTick[] = [];
  const seen = new Set<string>();
  for (let t = head; t && !seen.has(t.id); t = t.parentId ? byId.get(t.parentId) ?? null : null) {
    seen.add(t.id);
    chain.push(t);
  }
  return chain.reverse();
}

function upsert<T extends { id: string }>(list: T[], changes: (Partial<T> & { id: string })[] | undefined): T[] {
  if (!changes?.length) return list;
  const out = [...list];
  for (const change of changes) {
    const i = out.findIndex((x) => x.id === change.id);
    if (i >= 0) out[i] = { ...out[i], ...change };
    else out.push(change as T);
  }
  return out;
}

function renamePerson(state: WorldState, from: string, to: string): WorldState {
  const old = state.people[from];
  if (!old) return state;
  const swap = (ids: string[]) => [...new Set(ids.map((id) => (id === from ? to : id)))];
  const { [from]: _gone, ...people } = state.people;
  return {
    ...state,
    people: { ...people, [to]: { ...old, ...people[to], id: to } },
    present: swap(state.present),
    events: state.events.map((e) => ({ ...e, knownBy: swap(e.knownBy) })),
    threads: state.threads.map((t) => ({ ...t, involved: swap(t.involved) })),
    cues: state.cues.map((c) => (c.personId === from ? { ...c, personId: to } : c)),
  };
}

/** Two patches as one tick: the second was computed on top of the first. */
export function joinPatches(a: WorldPatch, b: WorldPatch): WorldPatch {
  const both = <K extends 'people' | 'events' | 'learned' | 'threads' | 'plants' | 'cues'>(k: K) =>
    [...(a[k] ?? []), ...(b[k] ?? [])] as NonNullable<WorldPatch[K]>;
  return {
    ...a, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)),
    people: both('people'), events: both('events'), learned: both('learned'), threads: both('threads'),
    plants: both('plants'), cues: both('cues'), fates: { ...a.fates, ...b.fates },
    minutes: (a.minutes ?? 0) + (b.minutes ?? 0),
  };
}

export function applyPatch(state: WorldState, patch: WorldPatch): WorldState {
  if (patch.rename) state = renamePerson(state, patch.rename.from, patch.rename.to);
  const people = { ...state.people };
  for (const p of patch.people ?? []) {
    // An update for somebody removed or promoted meanwhile must not bring them back.
    if (!people[p.id] && !p.name) continue;
    people[p.id] = { ...(people[p.id] ?? { name: p.name!, role: '', appearances: 0 }), ...p };
  }
  const gone = new Set(patch.removePeople ?? []);
  for (const id of gone) delete people[id];
  // A crowd nobody ever met thins out, longest known first.
  const strangers = Object.values(people).filter((p) => !p.met && !p.id.startsWith('cast:'));
  for (const p of strangers.slice(0, Math.max(0, Object.keys(people).length - MAX_PEOPLE))) delete people[p.id];

  let events = [...state.events, ...(patch.events ?? [])];
  for (const { eventId, who } of patch.learned ?? []) {
    events = events.map((e) => (e.id === eventId ? { ...e, knownBy: [...new Set([...e.knownBy, ...who])] } : e));
  }
  if (patch.answered?.length) events = events.map((e) => (patch.answered!.includes(e.id) ? { ...e, answered: true } : e));
  if (events.length > MAX_EVENTS) {
    // Old colour goes first; what mattered, and what the player did, stays reachable.
    const surplus = events.length - MAX_EVENTS;
    const drop = new Set([...events].sort((a, b) => (a.weight + (a.byPlayer ? 1 : 0)) - (b.weight + (b.byPlayer ? 1 : 0)) || a.at - b.at)
      .slice(0, surplus).map((e) => e.id));
    events = events.filter((e) => !drop.has(e.id));
  }
  return {
    clock: state.clock + Math.max(0, patch.minutes ?? 0),
    place: patch.place?.trim() || state.place,
    present: (patch.present ?? state.present).filter((id) => people[id]),
    people,
    events,
    threads: upsert(state.threads, patch.threads).filter((t) => !patch.removeThreads?.includes(t.id)),
    plants: upsert(state.plants, patch.plants).slice(-MAX_PLANTS),
    cues: [...state.cues, ...(patch.cues ?? [])].slice(-MAX_CUES),
    fates: { ...state.fates, ...(patch.fates ?? {}) },
    pulse: patch.pulse ?? state.pulse,
    seq: Math.max(state.seq, patch.seq ?? 0),
  };
}

export function foldWorld(file: Pick<WorldFile, 'base' | 'ticks'>, messages: Msg[]): { state: WorldState; head: WorldTick | null } {
  const head = headTick(file, messages);
  const folded = chainTo(file, head).reduce((s, t) => applyPatch(s, t.patch), file.base);
  return { state: rebase(folded, file, messages), head };
}

/** Highest id number the transcript still mentions. */
export const highestMark = (messages: Msg[]): number => messages.reduce((n, m) => {
  const w = m.extra?.world;
  return [w?.cueId, w?.personId].reduce((x, id) => Math.max(x, Number(/^[a-z](\d+)$/.exec(id ?? '')?.[1] ?? 0)), n);
}, 0);

/**
 * Bring stored counters into line with the transcript as it is now. Ids are never
 * handed out twice, even after a rollback, and hiding old messages must not leave
 * everything that waits on a message count waiting for a number long past.
 */
function rebase(state: WorldState, file: Pick<WorldFile, 'ticks'>, messages: Msg[]): WorldState {
  const count = readable(messages).length;
  const cap = (n: number) => Math.min(n, count);
  return {
    ...state,
    seq: file.ticks.reduce((n, t) => Math.max(n, t.patch.seq ?? 0), Math.max(state.seq, highestMark(messages))),
    plants: state.plants.map((p) => ({ ...p, plantedAt: cap(p.plantedAt) })),
    cues: state.cues.filter((c) => c.madeAt - count <= 2).map((c) => ({ ...c, madeAt: cap(c.madeAt) })),
    fates: Object.fromEntries(Object.entries(state.fates).map(([id, f]) => [id, { ...f, movedAt: cap(f.movedAt) }])),
    pulse: state.pulse.lastStrangerAt === undefined ? state.pulse : { ...state.pulse, lastStrangerAt: cap(state.pulse.lastStrangerAt) },
  };
}

/** Readable messages the world has not taken in yet. */
export function unreadMessages<T extends Msg>(messages: T[], head: WorldTick | null): T[] {
  const visible = readable(messages);
  return head ? visible.slice(visible.findIndex((m) => m.id === head.anchor.messageId) + 1) : visible;
}

/**
 * Fold the oldest part of the live chain into the base once the file grows long.
 * Forks that split off before the cut keep working from the new base, which is
 * an approximation, and the price of a bounded file.
 */
export function compactWorld(file: WorldFile, messages: Msg[]): WorldFile {
  if (file.ticks.length <= MAX_TICKS) return file;
  const chain = chainTo(file, headTick(file, messages));
  const cut = chain.slice(0, Math.max(0, chain.length - MAX_TICKS / 2));
  const cutIds = new Set(cut.map((t) => t.id));
  let ticks = file.ticks.filter((t) => !cutIds.has(t.id));
  // A story made of many abandoned branches: let the stalest branches go.
  if (ticks.length > MAX_TICKS) {
    const live = new Set(chain.map((t) => t.id));
    let surplus = ticks.length - MAX_TICKS;
    ticks = ticks.filter((t) => live.has(t.id) || surplus-- <= 0);
  }
  return {
    ...file,
    base: cut.reduce((s, t) => applyPatch(s, t.patch), file.base),
    ticks: ticks.map((t) => (t.parentId && cutIds.has(t.parentId) ? { ...t, parentId: null } : t)),
  };
}
