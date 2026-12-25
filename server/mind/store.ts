/**
 * Minds on disk. A character has one life, whichever chats they are in, so it is
 * kept per character (`life-<id>`). What each message did to them is kept per
 * chat (`chat-<id>`), and is only ever a reading of the transcript.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Percepts } from '../../shared/mind/live';
import type { Nature } from '../../shared/mind/types';
import { dirs, readJson, sanitizeId, writeJsonAtomic } from '../storage';

export interface LifeFile { version: 1; /** Hash of the card text it was read from. */ key: string; nature: Nature }
export interface ChatPercepts { version: 1; people: Record<string, Percepts> }

const lifeFile = (id: string) => path.join(dirs.minds, `life-${sanitizeId(id)}.json`);
const chatFile = (id: string) => path.join(dirs.minds, `chat-${sanitizeId(id)}.json`);
/** Readings kept per character. The oldest are read again from their words if they are ever needed. */
const MAX_KEPT = 4000;

export const loadLife = async (id: string): Promise<LifeFile | null> => {
  const f = await readJson<LifeFile | null>(lifeFile(id), null);
  return f?.version === 1 && f.nature?.version === 1 ? f : null;
};
export async function saveLife(id: string, file: LifeFile): Promise<void> {
  await fs.mkdir(dirs.minds, { recursive: true });
  await writeJsonAtomic(lifeFile(id), file);
}
export const deleteLife = (id: string) => fs.rm(lifeFile(id), { force: true });

export async function loadPercepts(chatId: string): Promise<ChatPercepts> {
  const f = await readJson<ChatPercepts | null>(chatFile(chatId), null);
  return f?.version === 1 && f.people ? f : { version: 1, people: {} };
}

const queues = new Map<string, Promise<unknown>>();
function enqueue(chatId: string, job: () => Promise<void>): Promise<void> {
  const run = (queues.get(chatId) ?? Promise.resolve()).then(job);
  const tail = run.catch(() => undefined);
  queues.set(chatId, tail);
  void tail.then(() => { if (queues.get(chatId) === tail) queues.delete(chatId); });
  return run;
}

/** Add readings. A rough one never replaces a careful one of the same words. */
export function addPercepts(chatId: string, characterId: string, fresh: Percepts): Promise<void> {
  return enqueue(chatId, async () => {
    const file = await loadPercepts(chatId);
    const mine = file.people[characterId] ??= {};
    let changed = false;
    for (const [id, p] of Object.entries(fresh)) {
      const had = mine[id];
      if (had && had.h === p.h && (p.rough || JSON.stringify(had) === JSON.stringify(p))) continue;
      delete mine[id];
      mine[id] = p;
      changed = true;
    }
    if (!changed) return;
    const ids = Object.keys(mine);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_KEPT))) delete mine[id];
    await fs.mkdir(dirs.minds, { recursive: true });
    await writeJsonAtomic(chatFile(chatId), file);
  });
}
export const deletePercepts = (chatId: string) => enqueue(chatId, () => fs.rm(chatFile(chatId), { force: true }));
