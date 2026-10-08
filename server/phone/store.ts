/**
 * Phone state on disk: one file per conversation, under `data/phones/`.
 *
 * Goes through the storage helpers, so a vaulted install encrypts it like every
 * other piece of the story. Writes are serialized per chat — reactions arrive
 * from several model calls at once, and two of them racing a read-modify-write
 * would silently drop a comment.
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import { dirs, readJson, sanitizeId, writeJsonAtomic } from '../storage';
import { trimPhone, type PhoneState } from '../../shared/phone';

export const PHONES_DIR = dirs.phones;

function phoneFile(chatId: string): string {
  return path.join(PHONES_DIR, `${sanitizeId(chatId)}.json`);
}

export async function loadPhone(chatId: string): Promise<PhoneState | null> {
  const raw = await readJson<PhoneState | null>(phoneFile(chatId), null);
  return raw && raw.version === 1 ? raw : null;
}

const queues = new Map<string, Promise<unknown>>();

/** Read, change and write one phone without interleaving another writer. */
export function withPhone<T>(chatId: string, fn: (state: PhoneState | null) => Promise<{ state: PhoneState | null; result: T }>): Promise<T> {
  const prev = queues.get(chatId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(async () => {
    const { state, result } = await fn(await loadPhone(chatId));
    if (state) {
      await fs.mkdir(PHONES_DIR, { recursive: true });
      await writeJsonAtomic(phoneFile(chatId), trimPhone(state));
    }
    return result;
  });
  const tail = run.catch(() => undefined);
  queues.set(chatId, tail);
  void tail.then(() => { if (queues.get(chatId) === tail) queues.delete(chatId); });
  return run;
}

export async function deletePhone(chatId: string): Promise<void> {
  await withPhone(chatId, async () => {
    await fs.rm(phoneFile(chatId), { force: true });
    return { state: null, result: undefined };
  });
}
