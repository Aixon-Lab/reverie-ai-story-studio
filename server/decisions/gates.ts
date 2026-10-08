/** Pure gates over decision answers. No I/O, so tests can mock the transport freely. */
import type { DecisionAnswer } from '../providers/decisions';

/**
 * Concentration of a distribution in [0,1]: 1 − normalized entropy.
 *
 * The Decisions schema marks `confidence` optional. When a provider leaves it
 * out, this is what the field is documented to summarise, so it is derived
 * rather than the answer being thrown away — but never invented from nothing:
 * a missing *distribution* still invalidates the answer.
 */
export function concentration(values: number[]): number {
  if (values.length < 2) return 1;
  const h = -values.reduce((s, p) => (p > 0 ? s + p * Math.log(p) : s), 0);
  return Math.max(0, Math.min(1, 1 - h / Math.log(values.length)));
}

/** Gap between the best and second-best option. */
export function margin(probabilities: Record<string, number> | number[]): number {
  const v = (Array.isArray(probabilities) ? probabilities : Object.values(probabilities)).slice().sort((a, b) => b - a);
  return (v[0] ?? 0) - (v[1] ?? 0);
}

/**
 * A choice is decisive when it is likely, concentrated *and* clearly ahead.
 *
 * The margin gate exists because Clef's self-reported confidence separates
 * right from wrong answers less sharply than Jev's did in independent tests
 * (0.81 vs 0.74), so confidence alone is not a safe switch. Probability mass
 * and a lead over the runner-up are both required.
 */
export function decisive(answer: DecisionAnswer | undefined, minProbability = 0.75, minMargin = 0.35, minConfidence = 0.5):
  answer is Extract<DecisionAnswer, { type: 'choice' }> {
  return answer?.type === 'choice' && answer.confidence >= minConfidence
    && (answer.probabilities[answer.choice] ?? 0) >= minProbability
    && margin(answer.probabilities) >= minMargin;
}
