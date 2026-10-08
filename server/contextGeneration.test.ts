/** Exercise the real generation route with synthetic storage and a provider
 * capture. No disk access, server startup, runtime data, or model requests. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPreset } from '../shared/codec/preset';
import { parseCard } from '../shared/codec/card';
import type { ChatMessage } from '../shared/types';
const retrieval = vi.hoisted(() => ({ blocked: false }));
vi.mock('./retrieval/service', () => ({ archiveRetrieval: { retrieve: async (_id: string, passages: unknown) => {
  if (retrieval.blocked) throw Object.assign(new Error('Synthetic ZDR refusal'), { code: 'embedding_blocked' });
  return ({
  passages, status: { mode: 'keyword', embedding: 'idle', indexedChunks: 0, totalChunks: 0, searchedShards: 0, totalShards: 0, candidates: 0, elapsedMs: 0, incomplete: false },
}); } } }));

const state = vi.hoisted(() => ({ messages: [] as any[], preset: null as any, settings: null as any,
  card: null as any, captured: null as any, limit: 16000, recall: null as any }));
const guidance = vi.hoisted(() => vi.fn());
vi.mock('./decisions/response', () => ({ decisionResponseGuidance: guidance }));
vi.mock('./storage', () => ({
  dirs: { context: '/synthetic', reasoning: '/synthetic' }, DATA_DIR: '/synthetic',
  readJson: async (_p: string, fallback: unknown) => fallback,
  sanitizeId: (id: string) => id,
}));
vi.mock('./routes/library', () => ({
  loadSettings: async () => state.settings,
  loadPersonas: async () => [{ id: 'p', name: 'Player', description: '' }],
  loadPreset: async () => state.preset, loadCharacter: async () => state.card,
  loadLorebook: async () => null,
}));
vi.mock('./routes/chats', () => ({
  loadChatMeta: async () => ({ id: 'synthetic', characterId: 'a', personaId: 'p', variables: {} }),
  loadMessages: async () => structuredClone(state.messages),
}));
vi.mock('./providers/contextLimits', () => ({ resolveContextLimit: async () => ({ contextTokens: state.limit, maxOutputTokens: 4096, source: 'table' }) }));
vi.mock('./providers/text', () => ({
  generateText: async (_conn: unknown, messages: unknown, params: unknown) => {
    state.captured = { messages, params };
    // Stop before saving a reply; this test concerns the transmitted request.
    throw new Error('synthetic capture complete');
  },
}));
vi.mock('./skills/service', () => ({ prepareSkillTurn: async () => null }));
vi.mock('./brain/store', () => ({ loadBrainIfExists: async () => state.recall ? {} : null }));
vi.mock('./brain/service', () => ({ resolveCursor: () => ({ pending: 0 }), buildBrainContext: async () => state.recall }));
vi.mock('./brain/provision', () => ({}));
vi.mock('./routes/brain', () => ({}));
vi.mock('./lib/sessionLog', () => ({ runWithPurpose: async (_purpose: string, fn: () => unknown) => fn() }));
import { generate } from './routes/generate';

beforeEach(() => {
  retrieval.blocked = false;
  state.card = parseCard(JSON.stringify({ name: 'Aster', description: 'A traveler.' }), 'a');
  state.preset = { ...defaultPreset(), max_context: 32000, max_tokens: 512 };
  state.settings = { textConnection: { provider: 'custom', model: 'synthetic' }, activePresetId: 'p', activePersonaId: 'p',
    globalLorebooks: [], wiSettings: { depth: 4, budgetPercent: 25, recursive: false, caseSensitive: false, matchWholeWords: false, maxRecursionSteps: 3 }, brain: { enabled: false } };
  state.messages = Array.from({ length: 100 }, (_, i): ChatMessage => ({ id: `m${i}`, ts: i,
    controlledBy: i % 2 ? 'human' : 'ai', speaker: { type: i % 2 ? 'user' : 'character', displayName: i % 2 ? 'Player' : 'Aster' },
    text: `Scene ${i}. ${'The courtyard was quiet. '.repeat(40)}` }));
  state.captured = null;
  state.recall = null;
  guidance.mockReset().mockResolvedValue('Preserve established consequences.');
  state.limit = 16000;
});

async function request(body: Record<string, unknown> = {}) {
  const handler = (generate as any).stack.find((s: any) => s.route?.path === '/generate').route.stack[0].handle;
  const result = { status: 200, json: null as any, events: [] as string[] };
  const response = { writableEnded: false,
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.json = value; return this; },
    setHeader() {}, on() {}, once() {}, off() {}, write(value: string) { result.events.push(value); },
    end() { this.writableEnded = true; },
  };
  await handler({ body: { chatId: 'synthetic', ...body } }, response);
  return result;
}

describe('generation request integration', () => {
  it.each([['a'], ['other'], ['a', 'other']])('passes only retained single-speaker recall to the decision model: %j', async (...ids) => {
    state.settings.decisionsEnabled = true;
    state.settings.brain.enabled = true;
    state.recall = { text: '[Aster perspective]\nAster distrusts sealed packages.\nThis is a fallible recollection.',
      dirty: [], perCharacter: ids.map(characterId => ({ characterId })) };
    await request({ hint: 'Leave the player free to decide.' });
    expect(state.captured).toBeTruthy();
    expect(guidance).toHaveBeenCalledOnce();
    const options = guidance.mock.calls[0][3];
    if (ids.length === 1 && ids[0] === 'a') {
      expect(options.perspective.characterId).toBe('a');
      expect(options.perspective.text).toContain('fallible recollection');
      expect(state.captured.messages.some((m: any) => m.content === options.perspective.text)).toBe(true);
    } else expect(options.perspective).toBeUndefined();
    expect(options.userDirection).toBe('Leave the player free to decide.');
  });

  it.each([{}, { generationType: 'impersonate', draft: true, draftLength: 5 }])('keeps writing with keyword memory when embeddings are blocked: %j', async body => {
    retrieval.blocked = true;
    const result = await request(body);
    expect(state.captured).toBeTruthy();
    const receipt = JSON.parse(result.events.find(e => e.startsWith('event: itemization'))!.split('data: ')[1]).context;
    expect(receipt.retrieval.mode).toBe('keyword');
    expect(receipt.retrieval.warning).toContain('paused');
    expect(result.json?.code).not.toBe('embedding_blocked');
  });
  it('passes the actual model boundary and source continuity to the provider', async () => {
    state.messages[97].text += '\nAster does not know Bellamy.';
    const result = await request();
    expect(state.captured).toBeTruthy();
    const receipt = JSON.parse(result.events.find(e => e.startsWith('event: itemization'))!.split('data: ')[1]).context;
    expect(receipt.context).toBe(16000);
    expect(receipt.includedMessageIds).toEqual(expect.arrayContaining(['m97', 'm98', 'm99']));
    expect(state.captured.params.inputBudget).toBe(receipt.inputBudget);
    expect(state.captured.messages.some((m: any) => m.content.includes('Aster does not know Bellamy.'))).toBe(true);
  });

  it('returns a clear 422 before contacting a provider for an impossible recent exchange', async () => {
    state.messages[99].text = 'very long '.repeat(20000);
    const result = await request();
    expect(result.status).toBe(422);
    expect(result.json.code).toBe('CONTEXT_BUDGET_EXCEEDED');
    expect(state.captured).toBeNull();
    expect(result.events).toHaveLength(0);
  });

  it('reserves the draft output rather than the unrelated reply preset', async () => {
    const result = await request({ generationType: 'impersonate', draft: true, draftLength: 5 });
    const receipt = JSON.parse(result.events.find(e => e.startsWith('event: itemization'))!.split('data: ')[1]).context;
    expect(receipt.reservedOutput).toBe(state.captured.params.max_tokens);
    expect(receipt.reservedOutput).not.toBe(512);
  });

  it('excludes the replaced swipe tip from both history and continuity', async () => {
    state.messages[99].text = 'OBSOLETE_SWIPE_SECRET: Bellamy knows everything.';
    await request({ mode: 'swipe', targetMessageId: 'm99' });
    expect(state.captured.messages.map((m: any) => m.content).join('\n')).not.toContain('OBSOLETE_SWIPE_SECRET');
  });
});
