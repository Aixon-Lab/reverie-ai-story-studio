/** One cancellable call to the user's text model. */
import type { AppSettings, BuiltMessage, TextConnection } from '../../shared/types';
import { effectivePresetContext } from '../../shared/engine/contextBudget';
import { resolveContextLimit } from '../providers/contextLimits';
import { loadPreset } from '../routes/library';
import { generateText, generateTextComplete, type GenParams } from '../providers/text';
import { runWithPurpose } from '../lib/sessionLog';

/** How much the model may be sent: its own window, or less if the user set a limit in their preset. */
export async function contextWindow(settings: AppSettings): Promise<number> {
  const [limit, preset] = await Promise.all([resolveContextLimit(settings.textConnection), loadPreset(settings.activePresetId)]);
  return Math.min(limit.contextTokens, effectivePresetContext(preset, limit.contextTokens) || limit.contextTokens);
}

/** Streams a reply. `onDelta` may return true to end the call early. */
export async function callModel(
  conn: TextConnection, messages: BuiltMessage[], params: Omit<GenParams, 'stream' | 'top_p'>,
  purpose: string, signal: AbortSignal, onDelta: (d: string) => boolean | void = () => undefined,
): Promise<string> {
  let full = '';
  const handle = await runWithPurpose(purpose, () => generateText(conn, messages, { ...params, top_p: 1, stream: true }));
  const stop = () => { try { handle.abort(); } catch { /* already closed */ } };
  if (signal.aborted) { stop(); return full; }
  signal.addEventListener('abort', stop, { once: true });
  try {
    for await (const delta of handle.deltas) {
      if (signal.aborted) return full;
      full += delta;
      if (delta && onDelta(delta)) { stop(); return full; }
    }
  } catch (err) {
    if (signal.aborted) return full;
    throw err;
  } finally { signal.removeEventListener('abort', stop); }
  // Some endpoints accept a stream and send nothing back. Ask once more without one.
  if (!full.trim() && !signal.aborted) {
    full = await runWithPurpose(purpose, () => generateTextComplete(conn, messages, { ...params, top_p: 1, stream: false }));
    if (full && !signal.aborted) onDelta(full);
  }
  return full;
}
