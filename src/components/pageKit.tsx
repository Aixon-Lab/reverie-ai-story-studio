/**
 * Small shared behaviour for the full pages: a status pill that never pushes
 * layout, a button that cannot be double-fired, modal keyboard behaviour and an
 * image fade-in. Timing comes from styles/motion.css and lib/motion.ts.
 */
import {
  useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Presence } from './motion/Presence';
import { GlobeLoader } from './GlobeLoader';
import { EASE_OUT, MS } from '../lib/motion';

/** Success clears itself; an error stays until dismissed or replaced. */
export function useStatus(linger = 2600) {
  const [state, setState] = useState<{ text: string; error: boolean }>({ text: '', error: false });
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setState({ text, error: false });
    // Longer messages stay longer.
    if (text) timer.current = window.setTimeout(() => setState({ text: '', error: false }), Math.max(linger, text.length * 55));
  }, [linger]);
  const fail = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setState({ text, error: true });
  }, []);
  const clear = useCallback(() => flash(''), [flash]);
  return { ...state, flash, fail, clear };
}

export function StatusPill({ text, error, onDismiss }: { text: string; error: boolean; onDismiss: () => void }) {
  return createPortal(
    <Presence>
      {text ? (
        <div className={`page-status m-rise${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
          <span>{text}</span>
          {error && <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>}
        </div>
      ) : null}
    </Presence>,
    document.body,
  );
}

/**
 * Runs one request at a time and says so without changing width. The handler
 * reports its own failures.
 */
export function AsyncButton({
  onClick, busyLabel, children, disabled, ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onClick: () => unknown | Promise<unknown>;
  busyLabel: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={async () => {
        if (running.current) return;
        running.current = true;
        setBusy(true);
        try { await onClick(); } finally {
          running.current = false;
          setBusy(false);
        }
      }}
    >
      <span className="m-stack">
        <span data-off={busy ? '' : undefined}>{children}</span>
        <span data-off={busy ? undefined : ''} aria-hidden={!busy}>
          {busy && <GlobeLoader size={13} />}{busyLabel}
        </span>
      </span>
    </button>
  );
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]):not([hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Ref for a dialog element: focus moves in, Tab stays in, Escape closes, focus
 * goes back to what opened it. ConfirmDialog listens in capture, so it wins.
 */
export function useModal(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  // Read at first render too: an autoFocus field takes focus before the ref runs.
  const before = useRef(typeof document === 'undefined' ? null : document.activeElement);
  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const inside = el.contains(document.activeElement);
    const opener = (inside ? before.current : document.activeElement) as HTMLElement | null;
    if (!inside) {
      el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || el.closest('[data-leaving]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      e.preventDefault();
      items[next].focus();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const now = document.activeElement;
      if (opener?.isConnected && (!now || now === document.body || el.contains(now))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
}

/** `ref={fadeWhenLoaded}` on an image: fades in if it was not already cached. */
export function fadeWhenLoaded(img: HTMLImageElement | null) {
  if (!img || img.complete) return;
  img.style.opacity = '0';
  const show = () => {
    img.style.opacity = '';
    img.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MS.base, easing: EASE_OUT });
  };
  img.addEventListener('load', show, { once: true });
  img.addEventListener('error', show, { once: true });
}
