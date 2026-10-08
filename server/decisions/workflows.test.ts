import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, CharacterCard, ChatMessage, Persona } from '../../shared/types';
import type { Skill } from '../../shared/skills/types';
import { requestDecision } from '../providers/decisions';
import { decideGenesisNeed, decideSkills, decideSpeaker } from './workflows';
import { scoutSkills, type SkillTurn } from '../skills/service';
import { generateOnce } from '../providers/text';

vi.mock('../providers/decisions', () => ({ requestDecision: vi.fn() }));
vi.mock('../providers/text', () => ({ generateOnce: vi.fn() }));
const mockDecision = vi.mocked(requestDecision);
const settings = {} as AppSettings;
const card = (name: string) => ({ id: name, name, description: `${name} lives here.`, personality: 'Quiet.' }) as CharacterCard;
const message = (text: string, hiddenFromPrompt = false) => ({
  id: text, text, hiddenFromPrompt, speaker: { displayName: 'Player', type: 'user' }, controlledBy: 'human',
}) as ChatMessage;
const turn = () => ({
  members: [{ card: card('Aster'), playedByUser: false, recentTurns: 0 },
    { card: card('Bellamy'), playedByUser: true, recentTurns: 2 }],
  persona: { name: 'Player' } as Persona, history: [message('What happened?')],
  narratorEnabled: false, genesisEnabled: false,
});
function answer(answers: Record<string, unknown>) {
  mockDecision.mockResolvedValue({ answers } as Awaited<ReturnType<typeof requestDecision>>);
}
const choice = (selected = 'cast_0', probability = 0.9, confidence = 0.9) => ({
  type: 'choice', choice: selected, probabilities: { [selected]: probability }, confidence,
});
beforeEach(() => { vi.resetAllMocks(); mockDecision.mockResolvedValue(null); });

describe('Decision turn decisions', () => {
  it('maps opaque eligible options and never offers a human controlled seat or disabled narrator', async () => {
    answer({ speaker: choice() });
    expect(await decideSpeaker(settings, turn())).toMatchObject({ next: 'Aster', urgency: 'reply' });
    const request = mockDecision.mock.calls[0][1];
    expect(request.questions.speaker).toMatchObject({ criteria: {
      cast_0: 'The next speaker is Aster.', human: 'The scene waits for the human to act or answer.',
    } });
    expect(Object.keys((request.questions.speaker as any).criteria)).toEqual(['cast_0', 'human']);
  });

  it('rejects fabricated options and unavailable results', async () => {
    answer({ speaker: choice('cast_1') });
    expect(await decideSpeaker(settings, turn())).toBeNull();
    mockDecision.mockResolvedValue(null);
    expect(await decideSpeaker(settings, turn())).toBeNull();
  });

  it.each([[0.74, 0.9], [0.9, 0.49]])('falls back when probability %s or confidence %s is too low', async (probability, confidence) => {
    answer({ speaker: choice('cast_0', probability, confidence) });
    expect(await decideSpeaker(settings, turn())).toBeNull();
  });

  it('preserves human and narrator routing semantics', async () => {
    answer({ speaker: choice('human') });
    expect(await decideSpeaker(settings, turn())).toMatchObject({ next: 'USER', urgency: 'await_user' });
    answer({ speaker: choice('narration') });
    expect(await decideSpeaker(settings, { ...turn(), narratorEnabled: true })).toMatchObject({ next: 'NARRATOR', urgency: 'beat' });
  });

  it('excludes hidden turns while keeping substantive recent content intact', async () => {
    const latest = 'Important continuity detail. '.repeat(2000);
    await decideSpeaker(settings, { ...turn(), history: [message('hidden sentinel', true), message(latest)] });
    const state = mockDecision.mock.calls[0][1].state as any;
    expect(state.transcript).toHaveLength(1);
    expect(state.transcript[0].text).toBe(latest);
    expect(JSON.stringify(state)).not.toContain('hidden sentinel');
  });

  it('preserves creative genesis hints by falling back for positive or ambiguous scans', async () => {
    for (const noul of [0.5, 0.95]) {
      answer({ speaker: choice(), genesis: { type: 'noul', noul } });
      expect(await decideSpeaker(settings, { ...turn(), genesisEnabled: true })).toBeNull();
    }
    answer({ speaker: choice(), genesis: { type: 'noul', noul: 0.1 } });
    expect(await decideSpeaker(settings, { ...turn(), genesisEnabled: true })).toMatchObject({ next: 'Aster' });
  });

  it('falls back without sending when name mapping is ambiguous or roster exceeds bounds', async () => {
    const input = turn();
    input.members.push({ card: card('aster'), playedByUser: false, recentTurns: 0 });
    expect(await decideSpeaker(settings, input)).toBeNull();
    input.members = Array.from({ length: 25 }, (_, i) => ({ card: card(`Member ${i}`), playedByUser: false, recentTurns: 0 }));
    expect(await decideSpeaker(settings, input)).toBeNull();
    expect(mockDecision).not.toHaveBeenCalled();
  });
});

describe('Decision genesis decision', () => {
  it('skips the paid scan only for a confident negative', async () => {
    const input = { history: [message('No one enters.')], existingNames: ['Aster'] };
    answer({ genesis: { type: 'noul', noul: 0.1 } });
    expect(await decideGenesisNeed(settings, input)).toEqual({ needed: false, hint: '' });
    for (const noul of [0.5, 0.95]) {
      answer({ genesis: { type: 'noul', noul } });
      expect(await decideGenesisNeed(settings, input)).toBeNull();
    }
  });
});

describe('Decision multi-label skill scout', () => {
  const input = () => ({ roster: ['Cooking', 'Martial Arts', 'Navigation'].map(name => ({ name, description: name }) as Skill),
    activeNames: [], history: [message('hidden sentinel', true), message('We must navigate and cook.')],
    characterName: 'Aster', personaName: 'Player', maxActive: 2 });

  it('selects several skills in one call, orders support and respects maxActive', async () => {
    answer({ skill_0: { type: 'noul', noul: 0.9 }, skill_1: { type: 'noul', noul: 0.85 }, skill_2: { type: 'noul', noul: 0.99 } });
    expect(await decideSkills(settings, input())).toEqual(['Navigation', 'Cooking']);
    expect(mockDecision).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockDecision.mock.calls[0][1])).not.toContain('hidden sentinel');
  });

  it('keeps LLM fallback for any uncertain answer rather than silently dropping skills', async () => {
    answer({ skill_0: { type: 'noul', noul: 0.9 }, skill_1: { type: 'noul', noul: 0.5 }, skill_2: { type: 'noul', noul: 0.1 } });
    expect(await decideSkills(settings, input())).toBeNull();
  });

  it('returns a valid empty selection and does not confuse it with failure', async () => {
    answer(Object.fromEntries([0, 1, 2].map(i => [`skill_${i}`, { type: 'noul', noul: 0.1 }])));
    expect(await decideSkills(settings, input())).toEqual([]);
  });

  it('does not silently truncate a large roster', async () => {
    expect(await decideSkills(settings, { ...input(), roster: Array(25).fill(input().roster[0]) })).toBeNull();
    expect(mockDecision).not.toHaveBeenCalled();
  });
});

describe('skill scout integration', () => {
  const scoutInput = () => ({
    settings: { textConnection: { provider: 'custom', model: 'synthetic' } } as AppSettings,
    turn: { roster: [{ name: 'Cooking', description: 'Food preparation', mode: 'auto', enabled: true }], used: [] } as unknown as SkillTurn,
    history: [message('Let us make dinner.')], characterName: 'Aster', persona: { name: 'Player' } as Persona,
  });
  it('does not pay for the old LLM scout after a valid empty decision', async () => {
    answer({ skill_0: { type: 'noul', noul: 0.1 } });
    expect(await scoutSkills(scoutInput())).toEqual([]);
    expect(generateOnce).not.toHaveBeenCalled();
  });
  it('uses the existing routed LLM scout when the decision model is unavailable', async () => {
    vi.mocked(generateOnce).mockResolvedValue('Cooking');
    expect(await scoutSkills(scoutInput())).toEqual(['Cooking']);
    expect(generateOnce).toHaveBeenCalledTimes(1);
  });
  it('respects disabled skill automation before either provider is contacted', async () => {
    const input = scoutInput();
    input.settings.skills = { selection: 'manual' } as any;
    expect(await scoutSkills(input)).toBeNull();
    expect(requestDecision).not.toHaveBeenCalled();
    expect(generateOnce).not.toHaveBeenCalled();
  });
});
