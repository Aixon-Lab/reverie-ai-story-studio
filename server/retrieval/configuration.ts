/** Model changes restart one bounded, automatic archive sweep. It reads one
 * canonical transcript at a time; immutable shards provide restart checkpoints. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { dirs, readJsonl, sanitizeId } from '../storage';
import { onVaultLock, vaultState } from '../vault';
import type { ChatMessage } from '../../shared/types';
import type { EmbeddingProgress, EmbeddingSettings } from '../../shared/embedding';
import { indexContinuity } from '../../shared/engine/continuity';
import { archiveRetrieval, disabledEmbedder } from './service';
import { RemoteEmbeddings } from './remoteEmbeddings';

let key = '';
let revision = -1;
let epoch = 0;
let remote: RemoteEmbeddings | undefined;
let progress: EmbeddingProgress = { state: 'disabled', model: '', completedChats: 0, indexedChunks: 0, totalChunks: 0 };
const pause = () => new Promise<void>(resolve => { const timer = setTimeout(resolve, 350); timer.unref(); });

export function embeddingProgress(): EmbeddingProgress {
  return { ...progress, ...(remote?.error ? { state: 'blocked', error: remote.error } : {}) };
}

export function configureEmbeddings(config?: EmbeddingSettings, retry = false): void {
  const next = config ?? { provider: 'disabled', model: '', revision: 0 };
  const nextRevision = next.revision ?? 0;
  // An older in-flight settings read must not revert a completed model switch.
  if (nextRevision < revision) return;
  const nextKey = JSON.stringify(next);
  if (nextKey === key && !retry) return;
  key = nextKey; revision = nextRevision; const run = ++epoch;
  remote = next.provider === 'openrouter' && next.model ? new RemoteEmbeddings(next) : undefined;
  archiveRetrieval.setEmbedder(remote ?? disabledEmbedder());
  progress = { state: remote ? 'checking' : 'disabled', model: next.model,
    completedChats: 0, indexedChunks: 0, totalChunks: 0 };
  if (remote) void sweep(run, remote);
}

async function sweep(run: number, embedder: RemoteEmbeddings): Promise<void> {
  const current = () => run === epoch && vaultState() !== 'locked';
  try {
    await embedder.prepare();
    if (!current()) return;
    const directory = await fs.opendir(dirs.chats);
    for await (const entry of directory) {
      if (!current()) return;
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const chatId = entry.name.slice(0, -6);
      if (sanitizeId(chatId) !== chatId) continue;
      let completed = false;
      while (current() && !completed) {
        const sourceRevision = archiveRetrieval.sourceRevision(chatId);
        const messages = await readJsonl<ChatMessage>(path.join(dirs.chats, entry.name));
        if (!current()) return;
        if (sourceRevision !== archiveRetrieval.sourceRevision(chatId)) continue;
        const passages = indexContinuity(messages);
        if (!passages.length) { await archiveRetrieval.forget(chatId); completed = true; break; }
        while (current() && sourceRevision === archiveRetrieval.sourceRevision(chatId)) {
          if (embedder.error) throw new Error(embedder.error);
          const result = await archiveRetrieval.retrieve(chatId, passages, []);
          if (!current()) return;
          progress = { ...progress, state: 'indexing', indexedChunks: result.status.indexedChunks,
            totalChunks: result.status.totalChunks };
          if (!result.status.incomplete) { completed = true; break; }
          await archiveRetrieval.pump();
          await pause();
        }
      }
      if (!current()) return;
      progress.completedChats++;
    }
    if (current()) progress.state = 'ready';
  } catch (error) {
    if (!current()) return;
    // Do not include paths, transcript text, or raw provider bodies in the UI.
    progress = { ...progress, state: 'blocked', error: embedder.error
      ?? 'Archive rebuild stopped. Check storage and the embedding connection, then retry in API Connections.' };
  }
}

onVaultLock(() => {
  ++epoch; key = ''; revision = -1; remote?.dispose(); remote = undefined;
  progress = { state: 'disabled', model: '', completedChats: 0, indexedChunks: 0, totalChunks: 0 };
});
