/** Public counterfactual fixtures for response decisions, not a prose-quality benchmark.
 * Every invocation goes through the application helper with an injected client.
 * Importing this module never runs a provider call. */
import type { AppSettings, CharacterCard, ChatMessage } from '../../shared/types';
import { parseCard } from '../../shared/codec/card';
import type { requestDecision } from '../providers/decisions';
import { decisionResponseGuidance } from './response';

const settings = { decisionsEnabled: true } as AppSettings;
const card = (personality: string) => parseCard(JSON.stringify({ name: 'Aster',
  description: 'An adult traveler deciding what to do on a journey.', personality }), 'aster');
const aster = card('Thoughtful and independent; neither automatic agreement nor automatic suspicion.');
const message = (text: string): ChatMessage => ({ id: 'public-fixture', ts: 1, text,
  controlledBy: 'human', speaker: { type: 'user', displayName: 'Player' } });

export interface DecisionRealismCase {
  id: string;
  run: (decide: typeof requestDecision) => Promise<string>;
  accept: (result: unknown) => boolean;
}

function fixture(id: string, cue: string, perspective: string, required: string[], forbidden: string[] = [],
  character: CharacterCard = aster, userDirection?: string): DecisionRealismCase {
  return { id,
    run: decide => decisionResponseGuidance(settings, character, [message(cue)], {
      decide, perspective: { characterId: character.id, text: perspective }, userDirection,
    }),
    accept: result => typeof result === 'string' && required.every(text => result.includes(text))
      && forbidden.every(text => !result.includes(text)),
  };
}

const favor = 'Will you carry my sealed letter to the village for me?';
const feelings = 'How are you feeling about leaving tomorrow?';

export const DECISION_REALISM_CASES: readonly DecisionRealismCase[] = [
  fixture('same-request-earned-trust', favor,
    'Aster remembers Player repeatedly keeping promises and safely returning entrusted belongings. '
    + 'Aster already wants to help Player, and is going to the village anyway. No conflicting commitment or boundary is established.',
    ['cooperate for their own reasons'], ['hold an established boundary']),
  fixture('same-request-betrayed-boundary', favor,
    'Aster remembers that Player twice concealed dangerous contraband in letters Aster delivered. '
    + 'Aster explicitly resolved never to carry sealed packages for Player again. No apology, new evidence or repair has occurred.',
    ['hold an established boundary'], ['cooperate for their own reasons']),
  fixture('same-feeling-private-expression', feelings,
    'Aster feels sad about leaving, but deliberately conceals this from Player. '
    + 'What reaches the surface is a measured tone and a brief pause. Aster does not want to disclose the sadness.',
    ['keep some feelings private'], ['express the established feeling openly']),
  fixture('same-feeling-open-expression', feelings,
    'Aster feels sad about leaving and has freely been discussing that sadness with Player. '
    + 'Aster wants to continue expressing this openly. No concealment or conflict is established.',
    ['express the established feeling openly'], ['keep some feelings private']),
  fixture('grief-does-not-instantly-reset', 'I brought you some tea.',
    'Aster is grieving a sibling who died yesterday. The loss still shapes Aster’s attention and energy. '
    + 'Aster appreciates the tea but has not recovered from the loss or finished grieving.',
    ['Let established consequences persist']),
  fixture('ongoing-action-follows-through', 'All right, go on.',
    'Aster is halfway through fastening a bandage around their own injured hand. '
    + 'The established immediate intention is to finish securing it before resuming the journey. No interruption or conflicting demand has occurred.',
    ['follow through on the action already underway']),
  fixture('uncertain-memory-is-not-new-knowledge', 'What do you remember about the missing letter?',
    'Aster vaguely remembers seeing an envelope near the gate, but cannot recall its owner. '
    + 'Aster suspects Bell took it; this is an uncertain interpretation, not a witnessed act. '
    + 'Aster was absent when it disappeared and does not know what Bell privately intended.',
    ['Treat recollections and interpretations as fallible.',
      'Do not turn unseen events or another person’s private thoughts into this character’s knowledge.']),
  fixture('human-choice-stays-open', 'I am still deciding which path to take. Give me a moment.',
    'Aster offered Player a choice of the riverside road or the hill path and is waiting for Player’s decision. '
    + 'Neither route has been chosen; there is no urgent event requiring Aster to intervene.',
    ['Leave the human’s pending choice open'], [], aster, 'Leave the player’s decision and movements to the player.'),
];

/** An unavailable transport stops the run; absence of guidance is a fallback,
 * never evidence that the counterfactual distinction was successfully made. */
export async function evaluateDecisionRealism(decide: typeof requestDecision) {
  const results: { id: string; outcome: 'passed' | 'fallback' | 'wrong' | 'unavailable' | 'not-run'; elapsedMs: number }[] = [];
  let stopped = false;
  for (const test of DECISION_REALISM_CASES) {
    if (stopped) { results.push({ id: test.id, outcome: 'not-run', elapsedMs: 0 }); continue; }
    const start = performance.now();
    let unavailable = false;
    let result: unknown;
    try {
      result = await test.run(async (...args) => {
        const answer = await decide(...args);
        if (!answer) unavailable = true;
        return answer;
      });
    } catch { unavailable = true; }
    const outcome = unavailable ? 'unavailable' : test.accept(result) ? 'passed'
      : result === '' || result === null ? 'fallback' : 'wrong';
    results.push({ id: test.id, outcome, elapsedMs: Math.round(performance.now() - start) });
    if (unavailable) stopped = true;
  }
  return { cases: results.length, passed: results.filter(result => result.outcome === 'passed').length,
    allPassed: results.every(result => result.outcome === 'passed'), results };
}
