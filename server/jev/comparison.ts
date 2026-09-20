/** Small matched-input comparison, with an explicit test key and fixed limits. */
import { turnDirectorPrompt, parseTurnDecision } from '../../shared/engine/agents';
import type { AppSettings } from '../../shared/types';
import { createJevClient, JEV_MODEL } from '../providers/jev';
import { zdrFetch } from '../providers/zdr';
import { decideJevTurn } from './workflows';
import { syntheticTurnInput } from './workflowEvaluation';

// This is the shipped default, not a claim about the user's private selection.
export const JEV_COMPARISON_MODEL = 'anthropic/claude-sonnet-4.5';
export async function compareJevTurnDirector(key: string) {
  const client = createJevClient(async () => key);
  const samples = [
    { id: 'address', text: 'Aster, which road leads to the village?', human: true, expected: 'Aster' },
    { id: 'mention', text: 'Bell, has Aster left my room key with you?', human: true, expected: 'Bell' },
    { id: 'human', text: 'Player, which road do you choose? Bell and I wait for your answer.', human: false, expected: 'USER' },
  ];
  const results: { id: string; jev: string | null; baseline: string | null; expected: string;
    jevMs: number; baselineMs: number; baselineCost: number | null }[] = [];
  for (const sample of samples) {
    const input = syntheticTurnInput(sample.text, sample.human);
    const start = performance.now();
    const decision = await decideJevTurn({ jevEnabled: true } as AppSettings, input, client.decide);
    const jevMs = Math.round(performance.now() - start);
    if (!decision) break;
    const prompt = turnDirectorPrompt(input);
    const baselineStart = performance.now();
    let baseline: string | null = null;
    let baselineCost: number | null = null;
    try {
      const response = await zdrFetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: JEV_COMPARISON_MODEL, max_tokens: 300, temperature: .3, stream: false,
          messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
      });
      if (response.ok) {
        const raw = await response.json() as { choices?: { message?: { content?: unknown } }[];
          usage?: { cost?: unknown } } | null;
        const content = raw?.choices?.[0]?.message?.content;
        if (typeof content === 'string') baseline = parseTurnDecision(content, ['Aster', 'Bell'],
          { narratorEnabled: false, genesisEnabled: false })?.next ?? null;
        if (typeof raw?.usage?.cost === 'number' && Number.isFinite(raw.usage.cost) && raw.usage.cost >= 0) baselineCost = raw.usage.cost;
      }
    } catch { /* No provider error bodies or credentials in benchmark reports. */ }
    results.push({ id: sample.id, jev: decision.next, baseline, expected: sample.expected,
      jevMs, baselineMs: Math.round(performance.now() - baselineStart), baselineCost });
    if (!baseline) break;
  }
  const complete = results.length === samples.length && results.every(r => r.baseline !== null);
  const baselineCost = results.every(r => r.baselineCost !== null)
    ? results.reduce((n, r) => n + r.baselineCost!, 0) : null;
  return { mode: 'matched-turn-director', jevModel: JEV_MODEL, baselineModel: JEV_COMPARISON_MODEL,
    complete, allCorrect: complete && results.every(r => r.jev === r.expected && r.baseline === r.expected),
    jevUsage: client.getStatus(), baselineCost, results,
    scope: 'Three synthetic group decisions, including cold-start Jev policy overhead. Not whole-chat cost, general accuracy or roleplay-quality evidence.' };
}
