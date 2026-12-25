/** The phone keeps living when its overlay is closed. Per-chat jobs serialize
 * narrative extraction, delivery recovery and memory ingestion. The server's
 * sweeper resumes pending work after restarts; no browser needs to stay open.
 */
import { dirs, listJsonFiles } from '../storage';
import type { PhoneState } from '../../shared/phone';
import { getPhone, populateFeed, pulse, resumePhoneReplies } from './service';
import { syncStoryToPhone } from './story';
import { ingestPhoneMemories } from './memory';
import { loadPhone, withPhone } from './store';
const jobs = new Map<string, Promise<void>>();
let timer: NodeJS.Timeout | undefined;

export function advancePhoneWorld(chatId: string): Promise<void> {
  const previous = jobs.get(chatId);
  if (previous) return previous;
  const run = (async () => {
    const state = await getPhone(chatId);
    if (!state) return;
    await syncStoryToPhone(chatId);
    const delivered = await loadPhone(chatId);
    if (!delivered) return;
    await ingestPhoneMemories(delivered);
    await resumePhoneReplies(chatId, delivered);
    if (delivered.settings.proactive) {
      await pulse(chatId);
      await populateFeed(chatId);
    }
  })().catch(async (err: Error) => {
    console.error('[phone] world action failed:', err.message);
    await withPhone(chatId, async s => {
      if (!s) return { state: null, result: undefined };
      const message = `Phone activity could not finish: ${err.message}`;
      if (!s.notifications.some(n => n.body === message && Date.now() - n.at < 5 * 60_000)) {
        s.notifications.push({ id: `phone-error-${Date.now()}`, at: Date.now(), app: 'gram', title: 'Phone', body: message, read: false });
      }
      return { state: s, result: undefined };
    }).catch(() => undefined);
  }).finally(() => { if (jobs.get(chatId) === run) jobs.delete(chatId); });
  jobs.set(chatId, run); return run;
}

export function startPhoneWorld(): void {
  if (timer) return;
  let sweeping = false;
  timer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    void (async () => {
      const phones = await listJsonFiles<PhoneState>(dirs.phones);
      // Dormant stories do not consume paid model calls indefinitely. Events
      // already scheduled still arrive from their persisted timestamps.
      const now = Date.now();
      for (const phone of phones) {
        const recent = Math.max(phone.createdAt, ...phone.events.map(e => e.at));
        if (now - recent < 6 * 60 * 60_000) await advancePhoneWorld(phone.chatId);
      }
    })().catch(err => console.error('[phone] sweep failed:', err.message)).finally(() => { sweeping = false; });
  }, 30_000);
  timer.unref?.();
}
