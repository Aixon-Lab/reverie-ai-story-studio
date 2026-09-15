/**
 * Token estimation. Provider-accurate tokenizers can be slotted in later;
 * for budgeting, ST itself falls back to heuristics for unknown models.
 * ~3.6 chars/token is a safe median for English prose across GPT/Claude/Gemini tokenizers.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const words = text.split(/\s+/).length;
  // English chars/token is unsafe for CJK, emoji, or mixed scripts. Use a
  // conservative UTF-8 byte allowance for non-ASCII codepoints instead.
  let ascii = 0, nonAsciiBytes = 0;
  for (const character of text) {
    const cp = character.codePointAt(0)!;
    if (cp < 128) ascii++;
    else nonAsciiBytes += cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  // blend word- and char-based estimates, biased slightly high (safer for budgets)
  return Math.ceil(Math.max(words * 1.35, ascii / 3.6 + nonAsciiBytes));
}

export function estimateMessagesTokens(messages: { content: string; name?: string }[]): number {
  // ~4 tokens overhead per message (role scaffolding)
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + (m.name ? estimateTokens(m.name) : 0) + 4, 0);
}
