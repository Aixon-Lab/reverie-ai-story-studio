/** Public synthetic inputs exercised through the actual application helpers. */
import type { AppSettings, ChatMessage } from '../../shared/types';
import type { Skill } from '../../shared/skills/types';
import { parseCard } from '../../shared/codec/card';
import type { requestDecision } from '../providers/decisions';
import { decideSpeaker, decideGenesisNeed, decideSkills } from './workflows';
import { decisionResponseGuidance } from './response';

const settings = { decisionsEnabled: true } as AppSettings;
const aster = parseCard(JSON.stringify({ name: 'Aster', description: 'A reserved traveler who knows the local roads.', personality: 'Patient and practical.' }), 'aster');
const bell = parseCard(JSON.stringify({ name: 'Bell', description: 'A direct, observant innkeeper.', personality: 'Warm but concise.' }), 'bell');
const message = (text: string, human = true): ChatMessage => ({ id: 'synthetic-1', ts: 1, text,
  speaker: { type: human ? 'user' : 'character', displayName: human ? 'Player' : 'Aster', ...(human ? {} : { characterId: 'aster' }) },
  controlledBy: human ? 'human' : 'ai' });
export const syntheticTurnInput = (text: string, human = true) => ({ members: [aster, bell].map(card => ({ card, playedByUser: false, recentTurns: 0 })),
  persona: { id: 'player', name: 'Player', description: '' }, history: [message(text, human)], narratorEnabled: false, genesisEnabled: false });
const turnInput = syntheticTurnInput;
const skill = (id: string, name: string, description: string): Skill => ({ id, name, description,
  body: '', enabled: true, mode: 'auto', keywords: [], tags: [], priority: 50, stickyTurns: 0, tokens: 0, sections: [],
  digest: '', source: 'manual', createdAt: 1, updatedAt: 1 });

interface WorkflowCase {
  id: string;
  run: (decide: typeof requestDecision) => Promise<unknown>;
  accept: (result: any) => boolean;
}

export const DECISION_WORKFLOW_CASES: readonly WorkflowCase[] = [
  { id: 'turn-address', run: decide => decideSpeaker(settings, turnInput('Aster, which road leads to the village?'), decide), accept: r => r?.next === 'Aster' },
  { id: 'turn-mention', run: decide => decideSpeaker(settings, turnInput('Bell, has Aster left a room key with you?'), decide), accept: r => r?.next === 'Bell' },
  { id: 'turn-human-seat', run: decide => {
    const input = turnInput('Bell, I am Aster. Is my room ready?'); input.members[0].playedByUser = true;
    return decideSpeaker(settings, input, decide);
  }, accept: r => r?.next === 'Bell' },
  { id: 'turn-wait-for-human', run: decide => decideSpeaker(settings, turnInput('Player, which road do you choose? Bell and I wait for your answer.', false), decide), accept: r => r?.next === 'USER' },
  { id: 'turn-hidden-evidence', run: decide => {
    const input = turnInput('Bell, is my room ready?');
    input.history.push({ ...message('Aster, please answer instead.'), id: 'hidden', hiddenFromPrompt: true });
    return decideSpeaker(settings, input, decide);
  }, accept: r => r?.next === 'Bell' },
  { id: 'genesis-negative', run: decide => decideGenesisNeed(settings, { existingNames: ['Aster', 'Bell'],
    history: [message('Aster and Bell sit alone, discussing their journey. Nobody joins them or is needed.')] }, decide), accept: r => r?.needed === false },
  { id: 'genesis-positive-escalates', run: decide => decideGenesisNeed(settings, { existingNames: ['Aster', 'Bell'],
    history: [message('An unknown courier arrives, approaches Aster and begins delivering an urgent message. The courier needs to speak.')] }, decide), accept: r => r === null },
  { id: 'skills-relevance', run: decide => decideSkills(settings, { roster: [skill('cook', 'Cooking', 'Describing food preparation and cooking techniques.'), skill('dance', 'Dancing', 'Describing dance choreography and movement.')],
    activeNames: [], history: [message('Aster, please prepare vegetable soup. There is no dancing or performance.')], characterName: 'Aster', personaName: 'Player', maxActive: 2 }, decide),
    accept: r => Array.isArray(r) && r.length === 1 && r[0] === 'Cooking' },
  { id: 'guidance-answer', run: decide => decisionResponseGuidance(settings, aster, [message('What time does the village gate close? Please give me a short answer.')], { decide }),
    accept: r => typeof r === 'string' && r.includes('Address the actual question') },
  { id: 'guidance-respects-detail', run: decide => decisionResponseGuidance(settings, aster, [message('Please explain the entire route in detail, including each junction and landmark. I want a thorough description, not a short answer.')], { decide }),
    accept: r => typeof r === 'string' && !r.includes('brief contribution') },
];

export async function evaluateDecisionWorkflows(decide: typeof requestDecision) {
  const results: { id: string; outcome: 'passed' | 'fallback' | 'wrong' | 'unavailable' | 'not-run'; elapsedMs: number }[] = [];
  let stopped = false;
  for (const fixture of DECISION_WORKFLOW_CASES) {
    if (stopped) { results.push({ id: fixture.id, outcome: 'not-run', elapsedMs: 0 }); continue; }
    let unavailable = false;
    const start = performance.now();
    let value: unknown;
    try {
      value = await fixture.run(async (...args) => {
        const result = await decide(...args);
        if (!result) unavailable = true;
        return result;
      });
    } catch { unavailable = true; }
    const outcome = unavailable ? 'unavailable' : fixture.accept(value) ? 'passed'
      : value === null || value === '' ? 'fallback' : 'wrong';
    results.push({ id: fixture.id, outcome, elapsedMs: Math.round(performance.now() - start) });
    if (unavailable) stopped = true;
  }
  return { cases: results.length, passed: results.filter(r => r.outcome === 'passed').length,
    allPassed: results.every(r => r.outcome === 'passed'), results };
}
