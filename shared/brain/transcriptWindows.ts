import type { TranscriptTurn } from './heuristics';
import { estimateTokens } from '../engine/tokens';

/** Bounded encoder batches even when a single original message is enormous.
 * Fragments retain their original ID; the cursor advances only after all
 * fragments are processed. Exact text is preserved across fragment joins. */
export function transcriptWindows(turns: TranscriptTurn[], budget: number): TranscriptTurn[][] {
  if (!Number.isFinite(budget) || budget < 64) throw new Error('Insufficient context for memory processing.');
  const limit = Math.floor(budget);
  const windows: TranscriptTurn[][] = [];
  let current: TranscriptTurn[] = [];
  let used = 0;
  for (const turn of turns) {
    const overhead = estimateTokens(`[id=${turn.id}] ${turn.speaker}: `) + 12;
    if (overhead + 1 >= limit) throw new Error('Memory source identifier exceeds its context budget.');
    let offset = 0;
    while (offset < turn.text.length) {
      // Binary search is tokenizer-independent and always makes progress.
      let lo = 1, hi = turn.text.length - offset, take = 0;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (estimateTokens(turn.text.slice(offset, offset + mid)) + overhead <= limit) { take = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (!take) throw new Error('A memory fragment cannot fit in the encoder context.');
      if (offset + take < turn.text.length) {
        const slice = turn.text.slice(offset, offset + take);
        const boundary = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '), slice.lastIndexOf(' '));
        if (boundary > take / 2) take = boundary + 1;
        if (/[\uD800-\uDBFF]/.test(turn.text[offset + take - 1])) take--;
      }
      const text = turn.text.slice(offset, offset + take);
      const cost = estimateTokens(text) + overhead;
      if (current.length && used + cost > limit) { windows.push(current); current = []; used = 0; }
      current.push({ ...turn, text });
      used += cost;
      offset += take;
    }
  }
  if (current.length) windows.push(current);
  return windows;
}
