/** Shared by the drawers: save status, typed drafts, and the guard on closing. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';

export interface Status {
  text: string;
  tone?: 'ok' | 'error' | 'muted';
  retry?: () => void;
}

/** One status line. Successes fade after a moment; errors stay until replaced. */
export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const timer = useRef(0);
  const show = useCallback((next: Status | null, ms = 2000) => {
    window.clearTimeout(timer.current);
    setStatus(next);
    if (next && (next.tone ?? 'ok') === 'ok') timer.current = window.setTimeout(() => setStatus(null), ms);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [status, show] as const;
}

/** A slot that is always there, so a message never moves its neighbours. */
export function StatusText({ status, className = '' }: { status: Status | null | undefined; className?: string }) {
  const tone = status?.tone ?? 'ok';
  return (
    <span className={`drawer-status is-${tone} ${className}`} role={tone === 'error' ? 'alert' : 'status'}>
      {status && <span key={status.text} className="drawer-status-text m-fade" title={status.text}>{status.text}</span>}
      {status?.retry && <button type="button" className="btn btn-ghost btn-sm" onClick={status.retry}>Retry</button>}
    </span>
  );
}

/**
 * Text that belongs to the typist until it is saved. The field never waits for,
 * or is overwritten by, a server reply while it has focus. Saves on a pause (when
 * `delay` is set), on blur and on unmount; a failed save keeps the text.
 */
export function useDraft(value: string, commit: (text: string) => unknown, delay?: number) {
  const [text, setText] = useState<string | null>(null);
  const pending = useRef<{ text: string; commit: (text: string) => unknown } | null>(null);
  const focused = useRef(false);
  const version = useRef(0);
  const timer = useRef(0);
  const sending = useRef<Promise<unknown>>(Promise.resolve());

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    const at = version.current;
    pending.current = null;
    // A blur that follows Enter waits for the save already on its way.
    if (next) sending.current = (async () => next.commit(next.text))();
    try {
      await sending.current;
    } catch {
      // Keep the text for the next try, unless something newer was typed.
      if (next && at === version.current) pending.current = next;
      return;
    }
    if (at === version.current && !focused.current) setText(null);
  }, []);

  useEffect(() => () => { void flush(); }, [flush]);

  return {
    value: text ?? value,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = e.target.value;
      version.current++;
      pending.current = { text: next, commit };
      setText(next);
      window.clearTimeout(timer.current);
      if (delay != null) timer.current = window.setTimeout(() => void flush(), delay);
    },
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; void flush(); },
    flush,
  };
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onCommit: (text: string) => unknown;
  delay?: number;
};

/** An input that keeps what you type. Key it by the record it edits. */
export function DraftInput({ value, onCommit, delay, ...rest }: FieldProps) {
  const { flush, ...draft } = useDraft(value, onCommit, delay);
  return (
    <input
      className="input"
      {...rest}
      {...draft}
      onKeyDown={(e) => { if (e.key === 'Enter') void flush(); }}
    />
  );
}

/** A number typed freely; an empty or unfinished entry is never saved as 0. */
export function DraftNumber({ value, onCommit, delay, ...rest }: Omit<FieldProps, 'value' | 'onCommit'> & {
  value: number;
  onCommit: (n: number) => unknown;
}) {
  return (
    <DraftInput
      {...rest}
      type="number"
      delay={delay}
      value={String(value)}
      onCommit={(t) => (t.trim() === '' || !Number.isFinite(Number(t)) ? undefined : onCommit(Number(t)))}
    />
  );
}

/** An editor with unsaved work asks before × / backdrop / Escape throws it away. */
let guard: (() => Promise<boolean>) | null = null;
export const mayClose = async () => (guard ? guard() : true);
export function useCloseGuard(ask: (() => Promise<boolean>) | null) {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    const mine = async () => (latest.current ? latest.current() : true);
    guard = mine;
    return () => { if (guard === mine) guard = null; };
  }, []);
}
