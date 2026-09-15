import { describe, expect, it } from 'vitest';
import { buildPrompt, type BuildInput } from './promptBuilder';
import { defaultPreset } from '../codec/preset';
import { parseCard } from '../codec/card';
import type { ChatMessage } from '../types';
import { ContextBudgetError, requestBudget } from './contextBudget';
import { estimateMessagesTokens } from './tokens';
import { indexContinuity, selectContinuity, sourceSpans } from './continuity';

function history(count = 200, repetitions = 120): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `message-${i}`, ts: i, controlledBy: i % 2 ? 'human' : 'ai',
    speaker: { type: i % 2 ? 'user' : 'character', displayName: i % 2 ? 'Player' : 'Aster' },
    text: `Turn ${i}. ${'The rain falls over the quiet courtyard. '.repeat(repetitions)}`,
  }));
}
function input(overrides: Partial<BuildInput> = {}): BuildInput {
  return { card: parseCard(JSON.stringify({ name: 'Aster', description: 'A traveler.' }), 'aster'),
    preset: { ...defaultPreset(), max_context: 32000, max_tokens: 2000 },
    persona: { id: 'player', name: 'Player', description: '' }, history: history(), model: 'test',
    wiEntries: [], wiSettings: { scanDepth: 4, budgetPercent: 25, recursive: false, caseSensitive: false, matchWholeWords: false, maxRecursionSteps: 3 },
    ...overrides };
}

describe('complete recent exchange and one request budget', () => {
  it('keeps complete recent messages even when older evidence has maximum semantic scores', () => {
    const messages = history(80, 45);
    const args = input({ history: messages, modelContext: 16000,
      continuityIndex: indexContinuity(messages).map(p => ({ ...p, retrievalScore: p.messageIndex < 70 ? 1 : 0 })),
      brainContext: 'MEMORY\n' + 'An older journey is remembered.\n'.repeat(1500),
      summary: 'An older account. '.repeat(2000) });
    const plan = buildPrompt(args);
    for (const message of messages.slice(-3)) {
      expect(plan.context.includedMessageIds).toContain(message.id);
      expect(plan.messages.some(m => m.content.includes(message.text.trim()))).toBe(true);
    }
    expect(plan.context.includedMessageIds).not.toContain(messages[0].id);
    expect(plan.totalTokens).toBeLessThanOrEqual(plan.context.inputBudget);
  });

  it('does not let hidden trailing messages remove the recency boost from visible corrections', () => {
    const messages = history(100, 20);
    messages[94].text = 'Correction: Bellamy must remain unaware of the hidden compass.';
    const before = buildPrompt(input({ history: messages, modelContext: 16000 }));
    expect(before.context.continuity?.sourceMessageIds).toContain(messages[94].id);
    const hidden = history(20, 1).map((m, i) => ({ ...m, id: `hidden-${i}`, hiddenFromPrompt: true }));
    const after = buildPrompt(input({ history: [...messages, ...hidden], modelContext: 16000 }));
    expect(after.context.includedMessageIds).toEqual(before.context.includedMessageIds);
    expect(after.context.continuity?.sourceMessageIds).toContain(messages[94].id);
  });
  it('automatically expands and contracts with the selected model', () => {
    const larger = buildPrompt(input({ modelContext: 128000 }));
    const smaller = buildPrompt(input({ modelContext: 16000 }));
    expect(larger.context.context).toBe(128000);
    expect(smaller.context.context).toBe(16000);
    expect(larger.context.includedMessageIds.length).toBeGreaterThan(smaller.context.includedMessageIds.length);
  });

  it('retains an explicit manual cap on a larger model', () => {
    const args = input({ modelContext: 128000 }); args.preset.context_mode = 'manual';
    expect(buildPrompt(args).context.context).toBe(32000);
  });
  it('protects long recent messages while memory, skills, examples and summary compete', () => {
    const args = input();
    args.brainContext = 'MEMORY\n' + 'Aster remembers the previous journey.\n'.repeat(1500);
    args.skillContext = 'ACTIVE SKILLS\n### SKILL: Travel\n' + 'travel '.repeat(9000);
    args.skillSelector = 'selector '.repeat(9000);
    args.summary = 'old summary '.repeat(9000);
    args.card.mes_example = '<START> ' + 'example '.repeat(9000);
    const plan = buildPrompt(args);
    expect(plan.context.includedMessageIds).toEqual(expect.arrayContaining(args.history.slice(-3).map(m => m.id)));
    expect(plan.context.reducedSections).toEqual(expect.arrayContaining(['summary', 'skillSelector']));
    expect(estimateMessagesTokens(plan.messages)).toBe(plan.totalTokens);
    expect(plan.totalTokens + plan.context.reservedOutput + plan.context.safetyMargin).toBeLessThanOrEqual(plan.context.context);
  });

  it('fails explicitly if the newest message itself cannot fit', () => {
    const messages = history(3, 1);
    messages[2].text = 'important '.repeat(20000);
    expect(() => buildPrompt(input({ history: messages }))).toThrow(ContextBudgetError);
  });

  it('fails explicitly rather than losing an oversized preceding message', () => {
    const messages = history(3, 1);
    messages[1].text = 'preceding '.repeat(20000);
    expect(() => buildPrompt(input({ history: messages }))).toThrow(/latest complete exchange/);
  });

  it('fails when non-optional instructions exceed capacity', () => {
    const args = input({ history: [] });
    args.card.description = 'description '.repeat(20000);
    expect(() => buildPrompt(args)).toThrow(ContextBudgetError);
  });

  it('uses the smaller model limit and actual draft output allowance', () => {
    const plan = buildPrompt(input({ history: history(15, 5), modelContext: 8192, reservedOutput: 3500, generationType: 'impersonate' }));
    expect(plan.context.context).toBe(8192);
    expect(plan.context.reservedOutput).toBe(3500);
    expect(plan.context.inputBudget).toBe(8192 - 3500 - Math.ceil(8192 * 0.04));
    expect(plan.messages.some(m => m.content.includes('Finish under 3500 tokens'))).toBe(true);
  });

  it('retains the last human cue through an extended run of AI turns', () => {
    const messages = history(25, 10);
    messages.forEach((m, i) => { if (i > 1) { m.controlledBy = 'ai'; m.speaker.type = 'character'; } });
    const plan = buildPrompt(input({ history: messages }));
    expect(plan.context.includedMessageIds).toContain(messages[1].id);
  });

  it('does not erase an AI story paragraph that starts with a tracker-like word', () => {
    const messages = history(3, 1);
    messages[2].text = 'Turn 3 of the winding staircase reveals Bellamy. Aster does not recognize him.';
    const plan = buildPrompt(input({ history: messages }));
    expect(plan.messages.some(m => m.content.includes(messages[2].text))).toBe(true);
    expect(plan.context.includedMessageIds).toContain(messages[2].id);
  });

  it('does not retrieve hidden model reasoning as story evidence', () => {
    const messages = history(3, 1);
    messages[2].text = '<think>Aster secretly knows HIDDEN_REASONING_PERSON.</think>Aster looks away.';
    const plan = buildPrompt(input({ history: messages }));
    expect(plan.messages.map(m => m.content).join('\n')).not.toContain('HIDDEN_REASONING_PERSON');
    const excerpts = indexContinuity(messages);
    for (const excerpt of excerpts) {
      const source = messages.find(m => m.id === excerpt.messageId)!;
      expect(source.text.slice(excerpt.offset, excerpt.offset + excerpt.text.length)).toBe(excerpt.text);
    }
  });

  it('reports stable IDs and does not retrieve hidden or empty text', () => {
    const messages = history(20, 50);
    messages[18].hiddenFromPrompt = true;
    messages[18].text = 'HIDDEN_SECRET: Aster never met Bellamy.';
    messages[17].text = '';
    const plan = buildPrompt(input({ history: messages }));
    expect(plan.messages.map(m => m.content).join('\n')).not.toContain('HIDDEN_SECRET');
    expect(plan.context.omittedMessages).toEqual(expect.arrayContaining([
      { id: messages[18].id, reason: 'hidden' }, { id: messages[17].id, reason: 'empty' },
    ]));
    expect(plan.itemization.find(i => i.messageId === messages[19].id)).toBeTruthy();
  });

  it.each(['normal', 'continue', 'narrate', 'impersonate', 'suggest_user'] as const)('respects its budget in %s mode', generationType => {
    const plan = buildPrompt(input({ history: history(30, 10), generationType }));
    expect(plan.context.includedMessageIds).toEqual(expect.arrayContaining(['message-27', 'message-28', 'message-29']));
    expect(plan.totalTokens).toBeLessThanOrEqual(plan.context.inputBudget);
  });

  it.each([NaN, Infinity, -1, 0])('rejects invalid context %s', presetContext => {
    expect(() => requestBudget({ presetContext, reservedOutput: 800 })).toThrow(ContextBudgetError);
  });

  it('does not mask an impossible output reservation by clamping it to half the model', () => {
    expect(() => requestBudget({ presetContext: 4096, reservedOutput: 4096 })).toThrow(ContextBudgetError);
  });

  it('preserves multilingual recent messages and exact budget accounting', () => {
    const messages = history(5, 1);
    messages[4].text = '她还不认识那个人。 वह उसे नहीं जानती। 🧭 '.repeat(50);
    const plan = buildPrompt(input({ history: messages }));
    expect(plan.messages.some(m => m.content === messages[4].text)).toBe(true);
    expect(plan.totalTokens).toBe(estimateMessagesTokens(plan.messages));
  });
});

describe('source-backed scene continuity', () => {
  it('finds a negative constraint at the end of a very long recent message', () => {
    const messages = history(200, 40);
    messages[197].text += '\nAster has never met Bellamy and does not know his name.';
    const plan = buildPrompt(input({ history: messages }));
    const evidence = plan.messages.find(m => m.content.startsWith('SOURCE-BACKED CONTINUITY'));
    expect(evidence?.content).toContain('Aster has never met Bellamy and does not know his name.');
    expect(plan.context.continuity?.sourceMessageIds).toContain(messages[197].id);
  });

  it('retrieves distant evidence with its exact source, without psychological admission or decay', () => {
    const messages = history(500, 5);
    messages[1].text = 'Aster promised to return the obsidian compass to Bellamy before sunrise.';
    const selected = selectContinuity({ passages: indexContinuity(messages), query: 'What about the obsidian compass?', budget: 700, recentStart: 495 });
    expect(selected.text).toContain(messages[1].text);
    expect(selected.sourceMessageIds).toContain(messages[1].id);
  });

  it('keeps a correction and its chronology rather than silently merging contradictory accounts', () => {
    const messages = history(8, 1);
    messages[1].text = 'Aster does not know Bellamy.';
    messages[7].text = 'Correction: Aster met Bellamy yesterday and knows his name.';
    const selection = selectContinuity({ passages: indexContinuity(messages), query: 'Aster Bellamy', budget: 1500, recentStart: 5 });
    expect(selection.text.indexOf(messages[1].text)).toBeLessThan(selection.text.indexOf(messages[7].text));
  });

  it('does not retain facts after edits, deletions, hides or branch replacement', () => {
    const messages = history(8, 1);
    messages[1].text = 'Aster never met SECRET_PERSON.';
    expect(indexContinuity(messages).some(p => p.text.includes('SECRET_PERSON'))).toBe(true);
    messages[1] = { ...messages[1], text: 'Aster is at home.', revision: 1 };
    expect(indexContinuity(messages).some(p => p.text.includes('SECRET_PERSON'))).toBe(false);
    expect(indexContinuity(messages.slice(2)).some(p => p.messageId === 'message-1')).toBe(false);
    messages[1].hiddenFromPrompt = true;
    expect(indexContinuity(messages).some(p => p.messageId === 'message-1')).toBe(false);
  });

  it('marks character dialogue as character evidence, not writer-established truth', () => {
    const messages = history(1, 1);
    messages[0].text = 'I know every secret Bellamy has.';
    expect(indexContinuity(messages)[0].authority).toBe('character');
  });

  it('preserves source offsets for sentence ends, unicode and large unpunctuated passages', () => {
    const text = '  雨。 First sentence!\n' + 'longtext '.repeat(2000) + ' End?';
    const spans = sourceSpans(text);
    expect(spans.length).toBeGreaterThan(5);
    for (const span of spans) expect(text.slice(span.offset, span.offset + span.text.length)).toBe(span.text);
  });

  it.each([0, 20, 80, 200, 500])('never overflows a %s-token evidence budget', budget => {
    const selected = selectContinuity({ passages: indexContinuity(history(50, 10)), query: 'rain courtyard', budget, recentStart: 46 });
    expect(selected.tokens).toBeLessThanOrEqual(budget);
  });

  it('does not fill memory space with repeated excerpts already in the conversation', () => {
    const messages = history(200, 100);
    const selected = selectContinuity({ passages: indexContinuity(messages), query: 'rain quiet courtyard', budget: 4000,
      recentStart: 196, includedMessageIds: new Set(messages.slice(-4).map(m => m.id)) });
    expect(selected.text).not.toContain('The rain falls over the quiet courtyard.');
  });
});
