/**
 * Gives conditionally rendered UI an exit. Wrap the condition, not the element:
 *
 *   <Presence>{open && <div className="menu m-pop">…</div>}</Presence>
 *
 * The CSS classes `m-pop`, `m-dialog`, `m-scrim`, `m-sheet-*`, `m-fade` and
 * `m-rise` carry the movement (styles/motion.css). While leaving, the subtree is
 * inert: it cannot be clicked, focused or read, and it is removed as soon as its
 * exit animation ends (immediately where animation is unavailable).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function Presence({ children }: { children: ReactNode }) {
  const open = !!children;
  const last = useRef<ReactNode>(null);
  const node = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);
  if (open) last.current = children;

  useLayoutEffect(() => {
    const el = node.current;
    if (!el || open) return;
    el.setAttribute('data-leaving', '');
    el.inert = true;
    let cancelled = false;
    const done = () => {
      if (cancelled) return;
      last.current = null;
      redraw((n) => n + 1);
    };
    const leaving = (el.getAnimations?.({ subtree: true }) ?? []).filter((a) =>
      (a as CSSAnimation).animationName?.startsWith('motion-out'),
    );
    if (!leaving.length) done();
    else void Promise.allSettled(leaving.map((a) => a.finished)).then(done);
    return () => {
      cancelled = true;
      el.removeAttribute('data-leaving');
      el.inert = false;
    };
  }, [open]);

  if (!open && !last.current) return null;
  return (
    <div ref={node} className="motion-presence">
      {open ? children : last.current}
    </div>
  );
}
