/** Real routes + decision workflows; synthetic in-memory storage and provider stubs only. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCard } from '../../shared/codec/card';
const state = vi.hoisted(() => ({ settings: {} as any, cards: [] as any[], group: {} as any,
  messages: [] as any[], decisionResult: null as any, requests: [] as any[], llmCalls: 0,
  llm: '{"next":"Aster","reason":"Addressed","urgency":"reply","alternates":[]}' }));
vi.mock('../storage', () => ({ dirs: {}, DATA_DIR: '/synthetic', sanitizeId: (id: string) => id }));
vi.mock('../routes/library', () => ({
  loadSettings: async () => state.settings,
  loadPersonas: async () => [{ id: 'p', name: 'Player', description: '' }],
  loadPreset: async () => ({}),
  loadCharacter: async (id: string) => state.cards.find(c => c.id === id),
  loadLorebook: async () => null,
}));
vi.mock('../routes/chats', () => ({
  loadChatMeta: async () => ({ id: 'synthetic', groupId: 'g', personaId: 'p', variables: {} }),
  loadMessages: async () => structuredClone(state.messages), loadGroup: async () => state.group,
}));
vi.mock('../providers/decisions', () => ({ requestDecision: async (settings: any, request: any) => {
  if (!settings.decisionsEnabled) return null;
  state.requests.push(request);
  return state.decisionResult;
} }));
vi.mock('../providers/text', () => ({ generateOnce: async () => { state.llmCalls++; return state.llm; } }));
vi.mock('../retrieval/service', () => ({}));
vi.mock('../brain/store', () => ({}));
vi.mock('../brain/service', () => ({}));
vi.mock('../brain/provision', () => ({}));
vi.mock('../routes/brain', () => ({}));
import { generate } from '../routes/generate';

beforeEach(() => {
  state.settings = { textConnection: { provider: 'custom', model: 'synthetic' }, activePersonaId: 'p', globalLorebooks: [], decisionsEnabled: false };
  state.cards = ['Aster', 'Bellamy', 'Disabled'].map((name, i) => parseCard(JSON.stringify({ name, description: 'A traveler.' }), `c${i}`));
  state.group = { id: 'g', members: ['c0', 'c1', 'c2'], disabledMembers: ['c2'], playAs: 'c1', narratorEnabled: false, genesisEnabled: false };
  state.messages = [
    { id: 'hidden', text: 'HIDDEN_SENTINEL', hiddenFromPrompt: true, speaker: { displayName: 'Player', type: 'user' }, controlledBy: 'human' },
    { id: 'visible', text: 'Aster, what happened?', speaker: { displayName: 'Player', type: 'user' }, controlledBy: 'human' },
  ];
  state.requests = []; state.llmCalls = 0; state.decisionResult = null;
  state.llm = '{"next":"Aster","reason":"Addressed","urgency":"reply","alternates":[]}';
});
async function request(route: '/turn' | '/genesis/scan') {
  const handler = (generate as any).stack.find((s: any) => s.route?.path === route).route.stack[0].handle;
  const result = { status: 200, body: null as any };
  const response = { status(code: number) { result.status = code; return this; }, json(body: any) { result.body = body; return this; } };
  await handler({ body: { chatId: 'synthetic' } }, response);
  return result;
}
function turnAnswer(probability = 0.95, selected = 'cast_0') {
  state.decisionResult = { answers: { speaker: { type: 'choice', choice: selected, confidence: 0.9, probabilities: { [selected]: probability } } } };
}

describe('Decision route integration', () => {
  it('uses the existing turn LLM unchanged when disabled', async () => {
    const result = await request('/turn');
    expect(result).toMatchObject({ status: 200, body: { next: 'Aster', speakerId: 'c0' } });
    expect(state.requests).toHaveLength(0);
    expect(state.llmCalls).toBe(1);
  });
  it('replaces a paid turn call with a confident allowed decision', async () => {
    state.settings.decisionsEnabled = true; turnAnswer();
    expect(await request('/turn')).toMatchObject({ status: 200, body: { next: 'Aster', speakerId: 'c0' } });
    expect(state.llmCalls).toBe(0);
    const sent = state.requests[0];
    expect(Object.keys(sent.questions.speaker.criteria)).toEqual(['cast_0', 'human']);
    expect(JSON.stringify(sent)).not.toContain('HIDDEN_SENTINEL');
    expect(sent.state.cast.some((c: any) => c.name === 'Disabled')).toBe(false);
    expect(sent.state.cast.find((c: any) => c.name === 'Bellamy').human).toBe(true);
  });
  it('derives speaker frequency only from visible nonempty turns', async () => {
    state.settings.decisionsEnabled = true; turnAnswer();
    const characterTurn = (id: string, text: string, hiddenFromPrompt = false) => ({
      id, text, hiddenFromPrompt, speaker: { displayName: 'Aster', type: 'character', characterId: 'c0' }, controlledBy: 'ai',
    });
    state.messages.unshift(characterTurn('visible-character', 'I will explain.'));
    state.messages.push(characterTurn('hidden-character', 'HIDDEN_CHARACTER_SENTINEL', true),
      characterTurn('empty-character', '   '));
    await request('/turn');
    const sent = state.requests[0];
    expect(sent.state.cast.find((c: any) => c.name === 'Aster').recentTurns).toBe(1);
    expect(JSON.stringify(sent)).not.toContain('HIDDEN_CHARACTER_SENTINEL');
    expect(sent.state.transcript.map((m: any) => m.text)).toEqual(['I will explain.', 'Aster, what happened?']);
  });
  it.each(['unavailable', 'uncertain', 'human-seat', 'disabled-narrator'])('preserves the existing fallback for %s', async mode => {
    state.settings.decisionsEnabled = true;
    if (mode === 'uncertain') turnAnswer(0.55);
    if (mode === 'human-seat') turnAnswer(0.95, 'cast_1');
    if (mode === 'disabled-narrator') turnAnswer(0.95, 'narration');
    expect(await request('/turn')).toMatchObject({ body: { next: 'Aster', speakerId: 'c0' } });
    expect(state.llmCalls).toBe(1);
  });
  it('retains the user seat when the decision model selects waiting for the human', async () => {
    state.settings.decisionsEnabled = true; turnAnswer(0.95, 'human');
    expect(await request('/turn')).toMatchObject({ body: { next: 'USER', urgency: 'await_user', speakerId: null } });
    expect(state.llmCalls).toBe(0);
  });
  it('makes neither decision call when genesis is disabled', async () => {
    state.settings.decisionsEnabled = true;
    expect(await request('/genesis/scan')).toMatchObject({ body: { needed: false, hint: '' } });
    expect(state.requests).toHaveLength(0); expect(state.llmCalls).toBe(0);
  });
  it('retains the existing genesis scan when the decision model is disabled', async () => {
    state.group.genesisEnabled = true; state.llm = '{"needed":true,"hint":"The courier at the door."}';
    expect(await request('/genesis/scan')).toMatchObject({ body: { needed: true, hint: 'The courier at the door.' } });
    expect(state.requests).toHaveLength(0); expect(state.llmCalls).toBe(1);
  });
  it('skips a paid genesis scan on confident negative evidence', async () => {
    state.settings.decisionsEnabled = true; state.group.genesisEnabled = true;
    state.decisionResult = { answers: { genesis: { type: 'noul', noul: 0.05 } } };
    expect(await request('/genesis/scan')).toMatchObject({ body: { needed: false, hint: '' } });
    expect(state.llmCalls).toBe(0);
    expect(JSON.stringify(state.requests)).not.toContain('HIDDEN_SENTINEL');
  });
  it.each([0.5, 0.95])('generates the creative hint through the LLM for genesis score %s', async noul => {
    state.settings.decisionsEnabled = true; state.group.genesisEnabled = true;
    state.decisionResult = { answers: { genesis: { type: 'noul', noul } } };
    state.llm = '{"needed":true,"hint":"The courier at the door."}';
    expect(await request('/genesis/scan')).toMatchObject({ body: { needed: true, hint: 'The courier at the door.' } });
    expect(state.llmCalls).toBe(1);
  });
});
