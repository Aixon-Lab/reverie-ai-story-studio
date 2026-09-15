import type { TranscriptTurn } from './heuristics';

/** Only source-quoted access claims may become witnessed knowledge. An event's
 * actor list is intentionally not used as a fallback. */
export function evidencedWitnesses(raw: unknown, turns: TranscriptTurn[]): string[] {
  if (!Array.isArray(raw)) return [];
  const result = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { name, messageId, quote } = item as Record<string, unknown>;
    if (typeof name !== 'string' || typeof messageId !== 'string' || typeof quote !== 'string' || quote.length < 8) continue;
    const turn = turns.find(t => t.id === messageId);
    if (!turn || !turn.text.includes(quote)) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Conservative, explicit third-person access. Unknown/first-person accounts
    // remain evidence for the reader, not a fabricated witnessed record.
    const access = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}\\s+(?:personally\\s+)?(?:saw|heard|watched|witnessed|was told|has seen|has heard)\\b`, 'iu');
    if (!access.test(quote) || /\b(?:not|never|didn't|hadn't|hasn't|couldn't|would|might|if|pretend|imagin\w*)\b/iu.test(quote) || quote.includes('?')) continue;
    result.add(name.trim());
  }
  return [...result].filter(Boolean);
}
