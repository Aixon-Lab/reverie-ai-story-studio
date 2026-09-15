import { beforeEach, describe, expect, it, vi } from 'vitest';
const calls = vi.hoisted(() => ({ requests: [] as any[] }));
vi.mock('../storage', () => ({ getSecret: async () => 'synthetic-test-key' }));
vi.mock('../lib/sessionLog', () => ({ currentPurpose: () => 'test', logRequest: () => ({ fail() {}, ok() {} }) }));
vi.mock('./zdr', () => ({ zdrFetch: async (_url: unknown, init: RequestInit) => {
  calls.requests.push(JSON.parse(String(init.body)));
  return new Response(JSON.stringify({ choices: [{ message: { content: 'synthetic reply' } }] }), { status: 200 });
} }));
import { generateText, generateTextComplete } from './text';
import { estimateMessagesTokens } from '../../shared/engine/tokens';

beforeEach(() => { calls.requests = []; });
const conn = { provider: 'custom' as const, model: 'synthetic', baseUrl: 'https://synthetic.invalid' };
const params = { temperature: 0.5, top_p: 1, max_tokens: 100, stream: false, inputBudget: 100 };

describe('provider input budget backstop', () => {
  it('blocks oversized streaming and complete requests before contacting a provider', async () => {
    const messages = [{ role: 'user' as const, content: 'large '.repeat(1000) }];
    await expect(generateText(conn, messages, params)).rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
    await expect(generateTextComplete(conn, messages, params)).rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
    expect(calls.requests).toHaveLength(0);
  });
  it('passes a fitting transcript intact without sending internal budget fields', async () => {
    const messages = [{ role: 'user' as const, content: 'Aster does not know Bellamy.' }];
    await generateTextComplete(conn, messages, params);
    expect(calls.requests[0].messages).toEqual(messages);
    expect(calls.requests[0].inputBudget).toBeUndefined();
  });
  it('checks retry instructions against the same bound', async () => {
    const messages = [{ role: 'user' as const, content: 'Aster waits.' }];
    const bounded = { ...params, inputBudget: estimateMessagesTokens(messages) };
    await generateTextComplete(conn, messages, bounded);
    await expect(generateTextComplete(conn, [...messages, { role: 'system', content: 'Extra retry instructions.' }], bounded))
      .rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
    expect(calls.requests).toHaveLength(1);
  });
});
