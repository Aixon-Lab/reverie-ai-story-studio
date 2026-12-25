/**
 * Structured decisions — deliberately separate from prose generation.
 *
 * A decision model reads a `state` and a set of typed questions and returns a
 * probability for every allowed option, in one forward pass, instead of writing
 * text. That makes it the right tool for the many small judgments a living
 * scene needs (who speaks, does she check her phone, would he text first) and
 * the wrong tool for anything a person will read. See DECISIONS.md.
 *
 * The default family is Cloudflare's Clef (Apache-2.0, served on OpenRouter as
 * `cloudflare/clef` and `cloudflare/clef-flash`), which is Jev-API compatible.
 *
 * ## Zero data retention is checked twice
 *
 * 1. Every request goes through `zdrFetch`, which forces
 *    `provider: { zdr: true, data_collection: "deny" }` onto the body.
 * 2. Before any state leaves the process, the public ZDR endpoint inventory must
 *    list the chosen model, and the request is pinned (`provider.only`) to
 *    exactly the provider tags that inventory names. A route that is not on that
 *    list never sees a byte, even if OpenRouter's own filter changed.
 *
 * Routes and their contexts change (Clef had one ZDR route in October 2026 and
 * three in December), so the request budget is derived from the smallest
 * eligible context today rather than from the model's headline number.
 */
import type { AppSettings } from '../../shared/types';
import { getSecret } from '../storage';
import { zdrFetch } from './zdr';
import { concentration } from '../decisions/gates';
export { concentration, decisive, margin } from '../decisions/gates';

export interface DecisionModelInfo {
  id: string;
  label: string;
  /** Wall-clock budget for one decision including the policy check. */
  timeoutMs: number;
  blurb: string;
}

export const DECISION_MODELS: Record<string, DecisionModelInfo> = {
  'cloudflare/clef': {
    id: 'cloudflare/clef', label: 'Clef', timeoutMs: 4000,
    blurb: '27B multimodal decision model (Qwen 27B fine-tune). The careful default.',
  },
  'cloudflare/clef-flash': {
    id: 'cloudflare/clef-flash', label: 'Clef Flash', timeoutMs: 3000,
    blurb: '9B, faster and cheaper; slightly weaker on look-alike names.',
  },
  // Same endpoint and question format. Added from the public ZDR inventory (2026-12-23) and one
  // independent benchmark: level with Clef on yes/no questions at about a tenth of its price,
  // weaker when there are dozens of options to pick from. `gates.ts` was tuned on Clef.
  'perplexity/pplx-decider-v1.2': {
    id: 'perplexity/pplx-decider-v1.2', label: 'Perplexity Decider', timeoutMs: 4000,
    blurb: 'About a tenth of the price of Clef. Good at yes/no, weaker with many options.',
  },
  'typesafe/jev-1.16': {
    id: 'typesafe/jev-1.16', label: 'Jev 1.16', timeoutMs: 4000,
    blurb: 'About a tenth of the price of Clef. Good at yes/no, weaker with many options.',
  },
};

export const DECISION_MODEL = 'cloudflare/clef';
const ENDPOINT = 'https://openrouter.ai/api/alpha/decisions';
const ZDR_INVENTORY = 'https://openrouter.ai/api/v1/endpoints/zdr';
/** Hard ceiling for the serialized request, whatever the endpoint advertises. */
const MAX_BODY_BYTES = 24_000;
const MAX_QUESTIONS = 64;

export function decisionModelOf(settings: Pick<AppSettings, 'decisionModel'> | undefined): string {
  const id = settings?.decisionModel;
  return id && Object.hasOwn(DECISION_MODELS, id) ? id : DECISION_MODEL;
}

/** True for ids that only answer typed questions — never offer them as prose models. */
export function isDecisionOnlyModel(id: string): boolean {
  return /^cloudflare\/clef(?:-|$)/i.test(id) || /^perplexity\/pplx-decider(?:-|$)/i.test(id) || /^typesafe\/jev(?:-|$)/i.test(id);
}

export type DecisionQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'noul'; instructions: string; criteria?: { true: string; false: string } }
  /** Ordered levels, lowest first. The score is the weighted mean level index. */
  | { type: 'score'; instructions: string; criteria: string[] };
export type DecisionAnswer =
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: 'noul'; noul: number }
  | { type: 'score'; score: number; confidence: number; probabilities: number[] };
export interface DecisionResult { answers: Record<string, DecisionAnswer> }
export interface DecisionRequest { state: unknown; questions: Record<string, DecisionQuestion> }

const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const probability = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Validate even schema-constrained providers: proxies and transport can fail. */
export function validateDecisionAnswers(raw: unknown, questions: DecisionRequest['questions']): DecisionResult | null {
  if (!record(raw) || !record(raw.answers)) return null;
  const answers: Record<string, DecisionAnswer> = {};
  for (const [id, q] of Object.entries(questions)) {
    const a = raw.answers[id];
    if (!record(a) || a.type !== q.type) return null;
    if (q.type === 'noul') {
      if (!probability(a.noul)) return null;
      answers[id] = { type: 'noul', noul: a.noul };
    } else if (q.type === 'score') {
      const n = q.criteria.length;
      if (typeof a.score !== 'number' || !Number.isFinite(a.score) || a.score < -0.001 || a.score > n - 1 + 0.001) return null;
      if (!record(a.probabilities)) return null;
      const dist = Array.from({ length: n }, (_, i) => a.probabilities[String(i)]);
      if (dist.some(p => !probability(p)) || Object.keys(a.probabilities).length !== n) return null;
      if (Math.abs(dist.reduce((s: number, v: number) => s + v, 0) - 1) > .015) return null;
      const confidence = probability(a.confidence) ? a.confidence : concentration(dist as number[]);
      answers[id] = { type: 'score', score: Math.max(0, Math.min(n - 1, a.score)), confidence, probabilities: dist as number[] };
    } else {
      if (typeof a.choice !== 'string' || !Object.hasOwn(q.criteria, a.choice) || !record(a.probabilities)) return null;
      const keys = Object.keys(q.criteria);
      if (Object.keys(a.probabilities).length !== keys.length || keys.some(k => !probability(a.probabilities[k]))) return null;
      const values = keys.map(k => a.probabilities[k] as number);
      if (Math.abs(values.reduce((s, v) => s + v, 0) - 1) > .015
        || a.probabilities[a.choice] + .001 < Math.max(...values)) return null;
      if (a.confidence !== undefined && !probability(a.confidence)) return null;
      answers[id] = { type: 'choice', choice: a.choice,
        confidence: probability(a.confidence) ? a.confidence : concentration(values),
        probabilities: Object.fromEntries(keys.map(k => [k, a.probabilities[k]])) };
    }
  }
  return { answers };
}

function validQuestion(q: unknown): boolean {
  if (!record(q) || typeof q.instructions !== 'string' || !q.instructions.trim()) return false;
  if (q.type === 'noul') return true;
  if (q.type === 'choice') {
    return record(q.criteria) && Object.keys(q.criteria).length >= 2 && Object.keys(q.criteria).length <= 255
      && Object.values(q.criteria).every(v => typeof v === 'string');
  }
  if (q.type === 'score') {
    return Array.isArray(q.criteria) && q.criteria.length >= 2 && q.criteria.length <= 10
      && q.criteria.every((v: unknown) => typeof v === 'string' && !!v.trim());
  }
  return false;
}

interface Eligibility { tags: string[]; context: number }

export type DecisionStatus = {
  state: 'idle' | 'ready' | 'unavailable'; reason?: string; model: string;
  requests: number; failures: number; inputTokens: number; cost: number; lastLatencyMs?: number;
};

/** Isolated clients let synthetic evaluation use an explicit credential without
 * opening application storage or changing its cooldown, cache, or counters. */
export function createDecisionClient(readKey: () => Promise<string | null | undefined> = () => getSecret('text.openrouter.apiKey')) {
  const status: DecisionStatus = {
    state: 'idle', model: DECISION_MODEL, requests: 0, failures: 0, inputTokens: 0, cost: 0,
  };
  function getStatus(): DecisionStatus { return { ...status }; }
  let retryAfter = 0;
  const policy = new Map<string, { expires: number; value: Eligibility }>();
  const flights = new Map<string, Promise<Eligibility | null>>();
  let active = 0;

  async function eligibility(model: string, signal: AbortSignal): Promise<Eligibility | null> {
    const cached = policy.get(model);
    if (cached && cached.expires > Date.now()) return cached.value;
    let flight = flights.get(model);
    if (!flight) {
      flight = (async () => {
        // Metadata has its own lifetime: one disconnected caller must not cancel
        // another caller's shared policy check.
        const res = await zdrFetch(ZDR_INVENTORY, { signal: AbortSignal.timeout(2000), redirect: 'error' });
        if (!res.ok) return null;
        const body: unknown = await res.json();
        const rows = record(body) && Array.isArray(body.data) ? body.data : [];
        const mine = rows.filter((e: unknown): e is Record<string, any> => record(e) && e.model_id === model
          && typeof e.tag === 'string' && /^[a-z0-9][a-z0-9/_.-]{0,63}$/i.test(e.tag));
        if (!mine.length) return null;
        const contexts = mine.map(e => Number(e.context_length)).filter(n => Number.isFinite(n) && n > 0);
        const value = { tags: [...new Set(mine.map(e => String(e.tag)))], context: contexts.length ? Math.min(...contexts) : 8192 };
        policy.set(model, { expires: Date.now() + 60_000, value });
        return value;
      })().catch(() => null).finally(() => { flights.delete(model); });
      flights.set(model, flight);
    }
    let abort: () => void = () => {};
    try {
      return await Promise.race([flight, new Promise<null>((_, reject) => {
        abort = () => reject(new Error('cancelled'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })]);
    } finally { signal.removeEventListener('abort', abort); }
  }

  /** Null preserves existing workflows. No prompt logs, retries or stored decisions. */
  async function decide(settings: Pick<AppSettings, 'decisionsEnabled' | 'decisionModel'>, request: DecisionRequest,
    opts: { signal?: AbortSignal } = {}): Promise<DecisionResult | null> {
    if (settings.decisionsEnabled !== true || opts.signal?.aborted || retryAfter > Date.now() || active >= 4) return null;
    if (!record(request) || !record(request.questions)) return null;
    const questions = Object.values(request.questions);
    if (!questions.length || questions.length > MAX_QUESTIONS || !questions.every(validQuestion)) return null;
    const model = decisionModelOf(settings);
    const info = DECISION_MODELS[model];
    let probe: string;
    try { probe = JSON.stringify({ model, state: request.state, questions: request.questions }); } catch { return null; }
    // A conservative input bound in UTF-8 bytes, below the model context.
    // Reject instead of silently deleting evidence or truncating.
    if (Buffer.byteLength(probe, 'utf8') > MAX_BODY_BYTES) return null;
    const started = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    opts.signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, info.timeoutMs);
    active++;
    status.model = model;
    let reason = `${info.label} is unavailable; existing models handle decisions.`;
    /** An oversized question is the caller's problem, not an outage. */
    let outage = true;
    try {
      const key = await readKey();
      if (!key) { reason = `Add an OpenRouter API key to use ${info.label}.`; throw new Error('missing key'); }
      const eligible = await eligibility(model, controller.signal);
      if (!eligible) {
        reason = `No zero-data-retention route for ${info.label} could be verified; existing models handle decisions.`;
        throw new Error('policy');
      }
      // ~1.5 bytes per token is pessimistic for Qwen tokenizers; it keeps the
      // request well inside the smallest eligible window.
      if (Buffer.byteLength(probe, 'utf8') > Math.floor(eligible.context * 1.5)) {
        outage = false;
        throw new Error('too large');
      }
      const body = JSON.stringify({ model, state: request.state, questions: request.questions,
        provider: { only: eligible.tags, allow_fallbacks: eligible.tags.length > 1 } });
      status.requests++;
      const res = await zdrFetch(ENDPOINT, {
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
      const result = validateDecisionAnswers(raw, request.questions);
      if (!result) throw new Error('invalid response');
      status.state = 'ready'; status.reason = undefined;
      return result;
    } catch {
      if (!opts.signal?.aborted && outage) {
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

const applicationClient = createDecisionClient();
export const requestDecision = applicationClient.decide;
export const getDecisionStatus = applicationClient.getStatus;
