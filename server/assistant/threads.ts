/** Assistant threads: one file each under data/assistant, sealed like every other private file. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TAG_THREAD, type AssistantThread, type AssistantThreadInfo, type AssistantTurn } from '../../shared/assistant';
import { DATA_DIR, listJsonFiles, readJson, sanitizeId, writeJsonAtomic } from '../storage';

const MAX_TURNS = 400;
const folder = () => path.join(DATA_DIR, 'assistant');
const fileOf = (id: string) => path.join(folder(), `${sanitizeId(id)}.json`);

const queues = new Map<string, Promise<unknown>>();
function inOrder<T>(id: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(id) ?? Promise.resolve()).then(work, work);
  const settled = next.catch(() => undefined).then(() => { if (queues.get(id) === settled) queues.delete(id); });
  queues.set(id, settled);
  return next;
}

async function write(thread: AssistantThread): Promise<AssistantThread> {
  await fs.mkdir(folder(), { recursive: true });
  thread.turns = thread.turns.slice(-MAX_TURNS);
  await writeJsonAtomic(fileOf(thread.id), thread);
  return thread;
}

export const newTurn = (turn: Omit<AssistantTurn, 'id' | 'at'>): AssistantTurn => ({ id: randomUUID(), at: Date.now(), ...turn });

export const loadThread = (id: string) => readJson<AssistantThread | null>(fileOf(id), null);

export async function listThreads(): Promise<AssistantThreadInfo[]> {
  const all = await listJsonFiles<AssistantThread>(folder());
  return all.filter((t) => t?.id && Array.isArray(t.turns))
    .map(({ turns, ...info }) => ({ ...info, count: turns.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createThread(input: { id?: string; title: string; turns?: AssistantTurn[]; at?: number }): Promise<AssistantThread> {
  const id = sanitizeId(input.id ?? randomUUID());
  const now = input.at ?? Date.now();
  return inOrder(id, async () => (await loadThread(id))
    ?? write({ id, title: input.title, createdAt: now, updatedAt: now, turns: input.turns ?? [] }));
}

/** Change a thread that still exists. A thread deleted while its answer was being written stays deleted. */
export function changeThread(id: string, change: (thread: AssistantThread) => void): Promise<AssistantThread | null> {
  return inOrder(id, async () => {
    const thread = await loadThread(id);
    if (!thread) return null;
    change(thread);
    return write(thread);
  });
}

export const addTurns = (id: string, turns: AssistantTurn[]) =>
  changeThread(id, (t) => { t.turns.push(...turns); t.updatedAt = Date.now(); });

export const removeThread = (id: string) => inOrder(id, () => fs.rm(fileOf(id), { force: true }));

/** Every ordinary thread. The tag thread is cleared on its own. */
export async function removeAllThreads(): Promise<void> {
  await Promise.all((await listThreads()).filter((t) => t.id !== TAG_THREAD).map((t) => removeThread(t.id)));
}
