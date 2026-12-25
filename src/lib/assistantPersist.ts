/** Where the assistant's button sits and how big its window is. Its threads live on the server. */
import type { SnapEdge } from './assistantSnap';

const KEY = 'reverie.desk.v1';

export interface AssistantChrome {
  docked: boolean;
  edge: SnapEdge;
  t: number;
  /** The large window with the thread list. */
  expanded: boolean;
  /** Where the user dragged the window; null while it sits by the button. */
  at: { x: number; y: number } | null;
}

export type OldThreads = Record<string, { role: string; text: string }[]>;

function read(): { chrome?: Partial<AssistantChrome>; threads?: OldThreads } {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
}

export function loadChrome(): AssistantChrome {
  const c = read().chrome;
  return {
    docked: c?.docked !== false,
    edge: c?.edge === 'left' || c?.edge === 'bottom' ? c.edge : 'right',
    t: typeof c?.t === 'number' && Number.isFinite(c.t) ? Math.min(1, Math.max(0, c.t)) : 0.38,
    expanded: c?.expanded === true,
    at: Number.isFinite(c?.at?.x) && Number.isFinite(c?.at?.y) ? { x: c!.at!.x, y: c!.at!.y } : null,
  };
}

/** Threads written before they moved out of the browser, if any are still waiting. */
export function oldThreads(): OldThreads | null {
  const t = read().threads;
  return t && typeof t === 'object' && Object.keys(t).length ? t : null;
}

export function saveChrome(chrome: AssistantChrome) {
  const threads = oldThreads();
  try { localStorage.setItem(KEY, JSON.stringify({ chrome, ...(threads ? { threads } : {}) })); } catch { /* private mode */ }
}

/** Call only once the server has them. */
export function forgetOldThreads() {
  try { localStorage.setItem(KEY, JSON.stringify({ chrome: loadChrome() })); } catch { /* private mode */ }
}
