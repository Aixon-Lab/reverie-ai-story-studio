/**
 * Reverie Assistant: what a thread holds, how the model asks to look something
 * up, and how a tagged message is changed.
 *
 * Every provider has to work, including plain local endpoints without native
 * tool calls, so a lookup is a line of text the model writes instead of an
 * answer: `<look>{"do":"search","query":"green jacket"}</look>`.
 */

/** The one thread for tagged messages. It can be cleared but is never one of the ordinary threads. */
export const TAG_THREAD = 'tags';
export const MAX_TAGS = 4;

export interface AssistantStep {
  /** "Searched all chats for “green jacket”" */
  label: string;
  /** Where in the app the thing lives, when it has a page. */
  to?: string;
}

/** One message changed, or ready to be changed, at the user's request. */
export interface AssistantEdit {
  chatId: string;
  messageId: string;
  name: string;
  before: string;
  after: string;
  state: 'ready' | 'applied' | 'undone';
}

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  /** What was open when it was asked. */
  where?: string;
  steps?: AssistantStep[];
  /** Messages this question was about. */
  tags?: { chatId: string; messageId: string; name: string; text: string }[];
  edits?: AssistantEdit[];
  /** The user pressed Stop, or the connection dropped. */
  stopped?: boolean;
}

export interface AssistantThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: AssistantTurn[];
}

export type AssistantThreadInfo = Omit<AssistantThread, 'turns'> & { count: number };

/** What the app is showing, read at the moment a question is sent. */
export interface AssistantView {
  path: string;
  label: string;
  drawer?: string;
  phone?: boolean;
  /** The words visible on screen. */
  screen?: string;
}

export const threadTitle = (question: string) => {
  const line = question.replace(/\s+/g, ' ').trim();
  return line.length > 56 ? `${line.slice(0, 55).replace(/\s+\S*$/, '')}…` : line || 'New thread';
};

// ---------- asking to look something up ----------

export type LookRequest = { do: string } & Record<string, unknown>;

const OPEN = '<look>';
const CLOSE = '</look>';

/** Every top-level `{…}` in the text, aware of strings. */
function objectsIn(text: string): string[] {
  const out: string[] = [];
  let depth = 0; let start = 0; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"' && depth) quoted = true;
    else if (c === '{') { if (!depth++) start = i; }
    else if (c === '}' && depth && !--depth) out.push(text.slice(start, i + 1));
  }
  return out;
}

/**
 * Splits a streamed reply into words for the reader and lookups for the server.
 * Nothing that could be the start of a lookup is released until it is known not
 * to be one, so the markup never reaches the screen.
 */
export class LookGate {
  private all = '';
  private sent = 0;
  private at = -1;

  /** Returns the text that is safe to show now. */
  push(delta: string): string {
    this.all += delta;
    if (this.at < 0) this.at = this.all.toLowerCase().indexOf(OPEN);
    let end = this.at < 0 ? this.all.length : this.at;
    if (this.at < 0) {
      const tail = this.all.slice(-OPEN.length + 1).toLowerCase();
      for (let n = tail.length; n > 0; n--) if (OPEN.startsWith(tail.slice(-n))) { end -= n; break; }
    }
    if (end <= this.sent) return '';
    const out = this.all.slice(this.sent, end);
    this.sent = end;
    return out;
  }

  /** What was held back only because it looked like a lookup and never became one. */
  flush(): string {
    if (this.at >= 0) return '';
    const out = this.all.slice(this.sent);
    this.sent = this.all.length;
    return out;
  }

  get looking(): boolean { return this.at >= 0; }
  /** The lookup is complete; anything after it would be invented results. */
  get closed(): boolean { return this.at >= 0 && this.all.toLowerCase().indexOf(CLOSE, this.at) >= 0; }
  /** Reply text without any lookup. */
  get words(): string { return (this.at < 0 ? this.all : this.all.slice(0, this.at)).trim(); }

  requests(): LookRequest[] {
    if (this.at < 0) return [];
    const end = this.all.toLowerCase().indexOf(CLOSE, this.at);
    const body = this.all.slice(this.at + OPEN.length, end < 0 ? undefined : end);
    return objectsIn(body).flatMap((raw) => {
      try {
        const v = JSON.parse(raw);
        return v && typeof v.do === 'string' ? [v as LookRequest] : [];
      } catch { return []; }
    });
  }
}

// ---------- changing a tagged message ----------

export interface TextChange { find: string; replace: string; all?: boolean }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same passage, forgiving only the characters models retype: quotes, dashes and spacing. */
function looseMatcher(find: string): RegExp {
  const body = escapeRe(find.trim())
    .replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]')
    .replace(/[-–—]/g, '[-–—]').replace(/…|\\\.\\\.\\\./g, '(?:…|\\.\\.\\.)').replace(/\s+/g, '\\s+');
  return new RegExp(body, 'g');
}

/**
 * Swap passages and leave every other character alone. All or nothing: a passage
 * that is missing or ambiguous is reported instead of guessed at.
 */
export function applyChanges(text: string, changes: TextChange[]): { text: string; problems: string[] } {
  const spots: { from: number; to: number; replace: string }[] = [];
  const problems: string[] = [];
  for (const c of changes) {
    if (!c.find?.trim()) { problems.push('A change had no passage to find.'); continue; }
    let found: { from: number; to: number }[] = [];
    for (let i = text.indexOf(c.find); i >= 0; i = text.indexOf(c.find, i + c.find.length)) found.push({ from: i, to: i + c.find.length });
    if (!found.length) found = [...text.matchAll(looseMatcher(c.find))].map((m) => ({ from: m.index!, to: m.index! + m[0].length }));
    if (!found.length) problems.push(`Not in the message: ${JSON.stringify(c.find.slice(0, 160))}`);
    else if (found.length > 1 && !c.all) problems.push(`Appears ${found.length} times, so quote more of the sentence around it: ${JSON.stringify(c.find.slice(0, 160))}`);
    else spots.push(...found.map((f) => ({ ...f, replace: c.replace ?? '' })));
  }
  spots.sort((a, b) => a.from - b.from);
  if (spots.some((s, i) => i > 0 && s.from < spots[i - 1].to)) problems.push('Two changes overlap. Combine them into one.');
  if (problems.length) return { text, problems };
  let out = ''; let at = 0;
  for (const s of spots) { out += text.slice(at, s.from) + s.replace; at = s.to; }
  return { text: out + text.slice(at), problems };
}

export interface DiffPart { kind: 'same' | 'cut' | 'new'; text: string }

/** Word diff between two versions, for showing exactly what changed. */
export function wordDiff(before: string, after: string): DiffPart[] {
  // Money, decimals and contractions stay whole; punctuation around a word does not count as part of it.
  const pieces = (s: string): string[] => s.match(/\s+|[$£€¥₹]?[\p{L}\p{N}]+(?:[.,'’:-][\p{L}\p{N}]+)*%?|[^\s]/gu) ?? [];
  const a = pieces(before); const b = pieces(after);
  let head = 0; while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0; while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail); const y = b.slice(head, b.length - tail);
  const parts: DiffPart[] = [];
  const add = (kind: DiffPart['kind'], text: string) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text; else parts.push({ kind, text });
  };
  add('same', a.slice(0, head).join(''));
  if (x.length * y.length > 1_500_000) { add('cut', x.join('')); add('new', y.join('')); }
  else {
    const w = y.length + 1; const lcs = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
      lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
    let i = 0; let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { add('same', x[i]); i++; j++; }
      else if (i < x.length && (j >= y.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) add('cut', x[i++]);
      else add('new', y[j++]);
    }
  }
  add('same', a.slice(a.length - tail).join(''));
  return parts;
}

// ---------- searching ----------

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const COMMON = new Set('the and for that this with from was were are you your his her she him they them what when where who why how did does has have had not but about into there their our out any all can could would tell said say says chat story'.split(' '));

export interface SearchQuery { phrase: string; terms: string[] }

/** Words worth looking for, cut to a stem so "jackets" finds "jacket". */
export function parseSearch(query: string): SearchQuery {
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  const useful = words.filter((w) => !COMMON.has(w) && (w.length > 2 || /\d/.test(w) || /[^\x00-\x7f]/.test(w)));
  const stem = (w: string) => (/^[a-z]{5,}$/.test(w) ? w.replace(/(?:ies|ing|ed|es|s)$/, (end, at) => (at >= 3 ? '' : end)) : w);
  return { phrase: words.join(' '), terms: [...new Set((useful.length ? useful : words).map(stem))] };
}

/** 0 when nothing matches. Rewards covering more of the query, then an exact phrase. */
export function scoreText(text: string, q: SearchQuery): number {
  if (!q.terms.length) return 0;
  const hay = fold(text);
  const hits = q.terms.filter((t) => (t.length < 4 && /^[a-z0-9]+$/.test(t) ? new RegExp(`\\b${t}\\b`).test(hay) : hay.includes(t))).length;
  if (!hits) return 0;
  const spaced = (hay.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
  return (hits / q.terms.length) ** 2 * 10 + (q.terms.length > 1 && spaced.includes(q.phrase) ? 6 : 0);
}

/** A window of the text around its first match. */
export function snippet(text: string, q: SearchQuery, size = 320): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= size) return flat;
  const low = flat.toLowerCase();
  const first = Math.min(...q.terms.map((t) => low.indexOf(t)).filter((i) => i >= 0), flat.length);
  const from = first === flat.length ? 0 : Math.max(0, Math.min(first - Math.floor(size / 3), flat.length - size));
  return `${from ? '…' : ''}${flat.slice(from, from + size).trim()}${from + size < flat.length ? '…' : ''}`;
}
