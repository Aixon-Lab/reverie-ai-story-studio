/**
 * In-app confirmation dialog.
 *
 * Replaces `window.confirm`, which renders as a browser chrome popup ("127.0.0.1
 * says…"), ignores the app's typography and theme, blocks the JS thread, and
 * cannot show a destructive action as destructive.
 *
 *   if (!await confirm({ title: 'Delete?', body: '…' })) return;
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import { Presence } from './motion/Presence';

export interface ConfirmOptions {
  /** The question. Short, and phrased so the primary button is unambiguous. */
  title: string;
  /** Consequences worth spelling out — what is lost, what is not. */
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Irreversible? Renders the action red and shows a warning glyph. */
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  body?: string;
  /** Accessible name of the field; defaults to the title. */
  label?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

type Request = ReturnType<typeof resolveCopy> & { id: number; field?: PromptOptions };

interface Api {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  prompt: (opts: PromptOptions) => Promise<string | null>;
}

const ConfirmContext = createContext<Api | null>(null);

function resolveCopy(opts: ConfirmOptions): Required<Pick<ConfirmOptions, 'title' | 'body' | 'confirmLabel' | 'cancelLabel' | 'danger'>> {
  const danger = !!opts.danger;
  const title = (opts.title ?? '').trim() || (danger ? 'Are you sure?' : 'Confirm');
  const body = (opts.body ?? '').trim()
    || (danger
      ? 'This cannot be undone.'
      : 'Please confirm to continue.');
  return {
    title,
    body,
    danger,
    confirmLabel: (opts.confirmLabel ?? '').trim() || (danger ? 'Delete' : 'Confirm'),
    cancelLabel: (opts.cancelLabel ?? '').trim() || 'Cancel',
  };
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<Request | null>(null);
  const [value, setValue] = useState('');
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const typed = useRef('');
  const nextId = useRef(0);
  typed.current = value;

  const open = useCallback((copy: ReturnType<typeof resolveCopy>, field: PromptOptions | undefined, resolve: (ok: boolean) => void) => {
    // A second request while one is open answers the first as cancelled rather
    // than dropping its promise on the floor and hanging the caller forever.
    resolver.current?.(false);
    resolver.current = resolve;
    const active = document.activeElement as HTMLElement | null;
    if (active && !dialogRef.current?.contains(active)) opener.current = active;
    setValue(field?.initial ?? '');
    typed.current = field?.initial ?? '';
    setState({ ...copy, field, id: ++nextId.current });
  }, []);

  const api = useMemo<Api>(() => ({
    confirm: (opts) => new Promise((resolve) => open(resolveCopy(opts), undefined, resolve)),
    prompt: (opts) => new Promise((resolve) => open(
      { ...resolveCopy({ ...opts, confirmLabel: opts.confirmLabel || 'Save' }), body: opts.body?.trim() ?? '' },
      opts,
      (ok) => resolve(ok ? typed.current : null),
    )),
  }), [open]);

  const close = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setState(null);
  }, []);

  // Focus the primary action (or the field) so Enter confirms and Escape cancels;
  // Tab stays inside, and focus returns to where it came from.
  useEffect(() => {
    if (!state) return;
    const t = window.setTimeout(() => {
      if (inputRef.current) { inputRef.current.focus(); inputRef.current.select(); }
      else confirmBtn.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(false);
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('input, button:not(:disabled)'));
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      e.preventDefault();
      items[next].focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [state, close]);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (!state && wasOpen.current && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    wasOpen.current = !!state;
  }, [state]);

  return (
    <ConfirmContext.Provider value={api}>
      {children}
      {createPortal(
        <Presence>{state && <div
          key={state.id}
          className="confirm-backdrop m-scrim"
          role="presentation"
          onMouseDown={(e) => {
            // Only a press that starts on the backdrop dismisses — not a drag off the dialog.
            if (e.target === e.currentTarget) close(false);
          }}
        >
          <div
            ref={dialogRef}
            className={`confirm-modal m-dialog${state.danger ? ' is-danger' : ''}`}
            role={state.field ? 'dialog' : 'alertdialog'}
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-body"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="confirm-head">
              {state.danger && (
                <span className="confirm-icon-wrap" aria-hidden>
                  <AlertTriangle size={18} strokeWidth={2.25} />
                </span>
              )}
              <div className="confirm-copy">
                <p id="confirm-title" className="confirm-title">{state.title}</p>
                {state.body && <p id="confirm-body" className="confirm-body">{state.body}</p>}
              </div>
            </div>
            {state.field && (
              <input
                ref={inputRef}
                className="input"
                aria-label={state.field.label || state.title}
                placeholder={state.field.placeholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) { e.preventDefault(); close(true); } }}
              />
            )}
            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => close(false)}
              >
                {state.cancelLabel}
              </button>
              <button
                ref={confirmBtn}
                type="button"
                className={`btn btn-sm ${state.danger ? 'btn-danger-solid' : 'btn-primary'}`}
                disabled={!!state.field && !value.trim()}
                onClick={() => close(true)}
              >
                {state.confirmLabel}
              </button>
            </div>
          </div>
        </div>}</Presence>,
        document.body,
      )}
    </ConfirmContext.Provider>
  );
}

/**
 * Ask the user to confirm. Resolves `true` only on the primary action —
 * backdrop click, Cancel and Escape all resolve `false`.
 */
export function useConfirm(): (opts: ConfirmOptions) => Promise<boolean> {
  return useDialogs().confirm;
}

/** Ask for one line of text (instead of `window.prompt`). `null` if cancelled. */
export function usePrompt(): (opts: PromptOptions) => Promise<string | null> {
  return useDialogs().prompt;
}

function useDialogs(): Api {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}
