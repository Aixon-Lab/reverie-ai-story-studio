import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../storage', () => ({ getSecret: () => { throw new Error('Evaluation must not read application credentials'); } }));
import { compareDecisionTurnDirector } from './comparison';
import { evaluateDecisionWorkflows } from './workflowEvaluation';

afterEach(() => vi.unstubAllGlobals());
describe('live comparison runner boundaries', () => {
  function network(refuse = false) {
    let fast = 0; let baseline = 0;
    const calls = vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith('/endpoints/zdr')) return Response.json({ data: [{ model_id: 'cloudflare/clef', tag: 'primeintellect', context_length: 16384 }] });
      const body = JSON.parse(String(init?.body));
      expect(body.provider).toMatchObject({ zdr: true, data_collection: 'deny' });
      expect(init?.redirect).toBe('error');
      if (String(url).endsWith('/decisions')) {
        const choice = ['cast_0', 'cast_1', 'human'][fast++];
        return Response.json({ answers: { speaker: { type: 'choice', choice, confidence: 1,
          probabilities: Object.fromEntries(Object.keys(body.questions.speaker.criteria).map(k => [k, k === choice ? 1 : 0])) } },
          usage: { input_tokens: 100, cost: .0000042 } });
      }
      if (refuse) return Response.json({ error: { message: 'No endpoints found matching data policy' } }, { status: 404 });
      expect(body.max_tokens).toBe(300);
      const next = ['Aster', 'Bell', 'USER'][baseline++];
      return Response.json({ choices: [{ message: { content: JSON.stringify({ next, reason: 'Synthetic', urgency: 'reply', alternates: [] }) } }],
        usage: { cost: .002 } });
    });
    vi.stubGlobal('fetch', calls);
    return calls;
  }
  it('uses the supplied credential for bounded matched calls, preserves ZDR, and reports actual totals', async () => {
    const calls = network();
    const report = await compareDecisionTurnDirector('synthetic-explicit-key');
    expect(report.allCorrect).toBe(true);
    expect(report.results).toHaveLength(3);
    expect(report.baselineCost).toBeCloseTo(.006);
    expect(report.decisionUsage.requests).toBe(3);
    expect(calls).toHaveBeenCalledTimes(7);
    expect(JSON.stringify(report)).not.toContain('synthetic-explicit-key');
  });
  it('stops after a baseline privacy refusal without dropping provider constraints or retrying', async () => {
    const calls = network(true);
    const report = await compareDecisionTurnDirector('synthetic-explicit-key');
    expect(report.complete).toBe(false);
    expect(report.allCorrect).toBe(false);
    expect(report.results[0].baseline).toBeNull();
    expect(report.baselineCost).toBeNull();
    expect(calls).toHaveBeenCalledTimes(3);
  });
  it('does not miscount unavailable model calls as a valid creative fallback', async () => {
    const run = vi.fn(async () => null);
    const report = await evaluateDecisionWorkflows(run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(report.passed).toBe(0);
    expect(report.results[0].outcome).toBe('unavailable');
    expect(report.results.slice(1).every(r => r.outcome === 'not-run')).toBe(true);
  });
});
