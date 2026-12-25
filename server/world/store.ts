/** World files on disk, one per conversation. Writes are queued per chat so a background pass and a click cannot lose each other. */
import path from 'node:path';
import fs from 'node:fs/promises';
import { dirs, readJson, sanitizeId, writeJsonAtomic } from '../storage';
import type { WorldFile } from '../../shared/world/types';

const worldFile = (chatId: string) => path.join(dirs.worlds, `${sanitizeId(chatId)}.json`);

export async function loadWorld(chatId: string): Promise<WorldFile | null> {
  const raw = await readJson<WorldFile | null>(worldFile(chatId), null);
  return raw?.version === 1 ? raw : null;
}

const queues = new Map<string, Promise<unknown>>();

function enqueue<T>(chatId: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(chatId) ?? Promise.resolve()).catch(() => undefined).then(job);
  const tail = run.catch(() => undefined);
  queues.set(chatId, tail);
  void tail.then(() => { if (queues.get(chatId) === tail) queues.delete(chatId); });
  return run;
}

export async function createWorld(file: WorldFile): Promise<WorldFile> {
  return enqueue(file.chatId, async () => {
    const existing = await loadWorld(file.chatId);
    if (existing) return existing;
    await fs.mkdir(dirs.worlds, { recursive: true });
    await writeJsonAtomic(worldFile(file.chatId), file);
    return file;
  });
}

/** Change an existing world. Return null from `fn` to leave it as it is. */
export function updateWorld(chatId: string, fn: (file: WorldFile) => WorldFile | null | Promise<WorldFile | null>): Promise<WorldFile | null> {
  return enqueue(chatId, async () => {
    const file = await loadWorld(chatId);
    if (!file) return null;
    const next = await fn(file);
    if (!next) return file;
    await writeJsonAtomic(worldFile(chatId), next);
    return next;
  });
}

export function deleteWorld(chatId: string): Promise<void> {
  return enqueue(chatId, () => fs.rm(worldFile(chatId), { force: true }));
}
