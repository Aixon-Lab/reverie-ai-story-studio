import type { ContextReceipt } from '../../shared/types';

const receipts = new Map<string, { at: number; context: ContextReceipt }>();
const TTL = 60 * 60 * 1000;
const key = (chat: string, character: string, provider: string, model: string) => JSON.stringify([chat, character, provider, model]);

/** Ephemeral, bounded, content-free telemetry. Never stores prompts or facts. */
export function recordContextReceipt(chat: string, character: string, provider: string, context: ContextReceipt): void {
  const k = key(chat, character, provider, context.model);
  receipts.delete(k);
  receipts.set(k, { at: Date.now(), context: structuredClone(context) });
  while (receipts.size > 200) receipts.delete(receipts.keys().next().value!);
}

export function lastContextReceipt(chat: string, character: string, provider: string, model: string) {
  const k = key(chat, character, provider, model);
  const item = receipts.get(k);
  if (!item) return undefined;
  if (Date.now() - item.at > TTL) { receipts.delete(k); return undefined; }
  return structuredClone(item);
}
