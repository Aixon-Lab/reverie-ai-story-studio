/** Jev's decision API is deliberately separate from prose generation. */
import type { AppSettings } from '../../shared/types';
import { getSecret } from '../storage';
import { zdrFetch } from './zdr';

export const JEV_MODEL = 'typesafe/jev-1.13';
export type JevQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'noul'; instructions: string; criteria?: { true: string; false: string } };
export type JevAnswer =
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: 'noul'; noul: number };
export interface JevResult { answers: Record<string, JevAnswer> }
export interface JevRequest { state: unknown; questions: Record<string, JevQuestion> }

const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const probability = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Validate even schema-constrained providers: proxies and transport can fail. */
export function validateJevAnswers(raw: unknown, questions: JevRequest['questions']): JevResult | null {
  if (!record(raw) || !record(raw.answers)) return null;
  const answers: Record<string, JevAnswer> = {};
  for (const [id, q] of Object.entries(questions)) {
    const a = raw.answers[id];
    if (!record(a) || a.type !== q.type) return null;
    if (q.type === 'noul') {
      if (!probability(a.noul)) return null;
      answers[id] = { type: 'noul', noul: a.noul };
    } else {
      if (typeof a.choice !== 'string' || !Object.hasOwn(q.criteria, a.choice)
        || !probability(a.confidence) || !record(a.probabilities)) return null;
      const keys = Object.keys(q.criteria);
      if (Object.keys(a.probabilities).length !== keys.length || keys.some(k => !probability(a.probabilities[k]))) return null;
      const values = keys.map(k => a.probabilities[k] as number);
      if (Math.abs(values.reduce((s, v) => s + v, 0) - 1) > .015
        || a.probabilities[a.choice] + .001 < Math.max(...values)) return null;
      answers[id] = { type: 'choice', choice: a.choice, confidence: a.confidence,
        probabilities: Object.fromEntries(keys.map(k => [k, a.probabilities[k]])) };
    }
  }
  return { answers };
}

/** Isolated clients let synthetic evaluation use an explicit credential without
 * opening application storage or changing its cooldown, cache, or counters. */
export function createJevClient(readKey: () => Promise<string | null | undefined> = () => getSecret('text.openrouter.apiKey')) {
  const status: { state: 'idle' | 'ready' | 'unavailable'; reason?: string; requests: number;
    failures: number; inputTokens: number; cost: number; lastLatencyMs?: number } = {
    state: 'idle', requests: 0, failures: 0, inputTokens: 0, cost: 0,
  };
  function getStatus() { return { ...status }; }
  let retryAfter = 0;
  let policyExpires = 0;
  let policyFlight: Promise<boolean> | undefined;
  let active = 0;

  async function eligible(signal: AbortSignal): Promise<boolean> {
    if (policyExpires > Date.now()) return true;
    if (!policyFlight) {
      policyFlight = (async () => {
        // Metadata has its own lifetime: one disconnected caller must not cancel
        // another caller's shared policy check.
        const res = await zdrFetch('https://openrouter.ai/api/v1/endpoints/zdr', {
          signal: AbortSignal.timeout(2000), redirect: 'error',
        });
        if (!res.ok) return false;
        const body: unknown = await res.json();
        const rows = record(body) && Array.isArray(body.data) ? body.data : [];
        const ok = rows.some((e: unknown) => record(e) && e.model_id === JEV_MODEL && e.tag === 'typesafe');
        if (ok) policyExpires = Date.now() + 60_000;
        return ok;
      })().finally(() => { policyFlight = undefined; });
    }
    let abort: () => void = () => {};
    try {
      return await Promise.race([policyFlight, new Promise<boolean>((_, reject) => {
        abort = () => reject(new Error('cancelled'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })]);
    } finally { signal.removeEventListener('abort', abort); }
  }

  /** Null preserves existing workflows. No prompt logs, retries or stored decisions. */
  async function decide(settings: Pick<AppSettings, 'jevEnabled'>, request: JevRequest,
    opts: { signal?: AbortSignal } = {}): Promise<JevResult | null> {
    if (settings.jevEnabled !== true || opts.signal?.aborted || retryAfter > Date.now() || active >= 4) return null;
    if (!record(request) || !record(request.questions)) return null;
    const questions = Object.values(request.questions);
    if (!questions.length || questions.length > 32 || questions.some(q => !record(q)
      || typeof q.instructions !== 'string' || !q.instructions.trim() || !['choice', 'noul'].includes(q.type)
      || (q.type === 'choice' && (!record(q.criteria) || Object.keys(q.criteria).length < 2
        || Object.keys(q.criteria).length > 255 || Object.values(q.criteria).some(v => typeof v !== 'string'))))) return null;
    let body: string;
    try { body = JSON.stringify({ model: JEV_MODEL, state: request.state, questions: request.questions,
      provider: { only: ['typesafe'], allow_fallbacks: false } }); } catch { return null; }
    // Deliberately below the 32k model context. UTF-8 bytes are a conservative
    // input bound; reject instead of silently deleting evidence or truncating.
    if (Buffer.byteLength(body, 'utf8') > 24_000) return null;
    const started = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    opts.signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 2500);
    active++;
    let reason = 'Jev is unavailable; existing models handle decisions.';
    try {
      const key = await readKey();
      if (!key) { reason = 'Add an OpenRouter API key to use Jev.'; throw new Error('missing key'); }
      if (!await eligible(controller.signal)) {
        reason = 'Jev ZDR eligibility could not be verified; existing models handle decisions.';
        throw new Error('policy');
      }
      status.requests++;
      const res = await zdrFetch('https://openrouter.ai/api/v1/systemone', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body, signal: controller.signal, redirect: 'error',
      });
      if (!res.ok) throw new Error('provider');
      const raw: unknown = await res.json();
      // An unusable decision can still be billed. Count reported usage before
      // validating answers so failures do not make the feature appear cheaper.
      if (record(raw) && record(raw.usage)) {
        if (Number.isFinite(raw.usage.input_tokens) && raw.usage.input_tokens >= 0) status.inputTokens += raw.usage.input_tokens;
        if (Number.isFinite(raw.usage.cost) && raw.usage.cost >= 0) status.cost += raw.usage.cost;
      }
      const result = validateJevAnswers(raw, request.questions);
      if (!result) throw new Error('invalid response');
      status.state = 'ready'; status.reason = undefined;
      return result;
    } catch {
      if (!opts.signal?.aborted) {
        status.state = 'unavailable'; status.reason = reason; status.failures++;
        retryAfter = Date.now() + 30_000;
      }
      return null;
    } finally {
      status.lastLatencyMs = Date.now() - started;
      clearTimeout(timeout); opts.signal?.removeEventListener('abort', abort); active--;
    }
  }
  return { decide, getStatus };
}

const applicationClient = createJevClient();
export const decideJev = applicationClient.decide;
export const getJevStatus = applicationClient.getStatus;
