import { describe, expect, it } from 'vitest';
import type { DecisionResult } from '../providers/decisions';
import { evaluateDecisions, DECISION_EVALUATION_CASES } from './evaluation';

function correct(index: number): DecisionResult {
  const fixture = DECISION_EVALUATION_CASES[index];
  return { answers: Object.fromEntries(Object.entries(fixture.expected).map(([id, expected]) => {
    if ('noul' in expected) return [id, { type: 'noul', noul: expected.noul ? .99 : .01 }];
    const question = fixture.request.questions[id];
    if (question.type !== 'choice') throw new Error('Invalid fixture');
    return [id, { type: 'choice', choice: expected.choice, confidence: 1,
      probabilities: Object.fromEntries(Object.keys(question.criteria).map(k => [k, k === expected.choice ? 1 : 0])) }];
  })) };
}

describe('synthetic live evaluation accounting', () => {
  it('reports success only when every fixture has a confident correct answer', async () => {
    let index = 0;
    const report = await evaluateDecisions(async request => {
      expect(request).toEqual(DECISION_EVALUATION_CASES[index].request);
      return correct(index++);
    });
    expect(report.allPassed).toBe(true);
    expect(report.compatible).toBe(true);
    expect(report.passed).toBe(8);
    expect(index).toBe(8);
  });
  it('does not count wrong or uncertain answers as successes', async () => {
    let index = 0;
    const report = await evaluateDecisions(async () => {
      const result = correct(index);
      if (index === 0) result.answers.speaker = { type: 'choice', choice: 'bell', confidence: 1, probabilities: { aster: 0, bell: 1, human: 0 } };
      if (index === 1) result.answers.speaker = { type: 'choice', choice: 'bell', confidence: .2, probabilities: { aster: .3, bell: .4, human: .3 } };
      if (index === 4) result.answers.genesis = { type: 'noul', noul: .45 };
      index++;
      return result;
    });
    expect(report.allPassed).toBe(false);
    expect(report.compatible).toBe(true);
    expect(report.passed).toBe(5);
    expect(report.results[0].outcome).toBe('wrong');
    expect(report.results[1].outcome).toBe('uncertain');
    expect(report.results[4].outcome).toBe('uncertain');
  });
  it.each(['null', 'throws', 'missing-answer'])('stops after %s and distinguishes unattempted fixtures', async mode => {
    let calls = 0;
    const report = await evaluateDecisions(async () => {
      calls++;
      if (mode === 'throws') throw new Error('Provider echoed a credential: synthetic-sensitive-text');
      return mode === 'null' ? null : { answers: {} };
    });
    expect(calls).toBe(1);
    expect(report.allPassed).toBe(false);
    expect(report.compatible).toBe(false);
    expect(report.completed).toBe(0);
    expect(report.results[0].outcome).toBe('unavailable');
    expect(report.results.slice(1).every(r => r.outcome === 'not-run')).toBe(true);
    expect(JSON.stringify(report)).not.toContain('synthetic-sensitive-text');
  });
  it('does not allow a runner to mutate the public fixtures for later evaluations', async () => {
    const before = structuredClone(DECISION_EVALUATION_CASES);
    await evaluateDecisions(async request => { request.state = 'changed'; delete request.questions.speaker; return null; });
    expect(DECISION_EVALUATION_CASES).toEqual(before);
  });
});
