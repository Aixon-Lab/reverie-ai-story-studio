/** Composer tool: let story time go by. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Clock } from 'lucide-react';
import type { SkipSpan } from '@shared/world/clock';
import { Presence } from '../motion/Presence';
import './world.css';

const SPANS: { id: SkipSpan; label: string }[] = [
  { id: 'while', label: 'A couple of hours' },
  { id: 'tonight', label: 'Until this evening' },
  { id: 'tomorrow', label: 'Until morning' },
  { id: 'days', label: 'A few days' },
  { id: 'weeks', label: 'A couple of weeks' },
];
const MENU_WIDTH = 220;
const EDGE = 8;

export function PassTime({ disabled, onPass }: { disabled: boolean; onPass: (span: SkipSpan) => void }) {
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState({ left: EDGE, bottom: 0, maxHeight: 400 });
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  // Fixed to the window, so no scrolling or clipping parent can cut it off.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (!r) return;
      setSpot({
        left: Math.max(EDGE, Math.min(r.left, window.innerWidth - MENU_WIDTH - EDGE)),
        bottom: window.innerHeight - r.top + EDGE,
        maxHeight: Math.max(120, r.top - EDGE * 2),
      });
    };
    place();
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    // Captured, so the same key press does not also stop a reply or close a panel.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close]);

  function onMenuKey(e: ReactKeyboardEvent) {
    if (e.key === 'Tab') {
      e.preventDefault();
      return close(true);
    }
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('button')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    items[to].focus();
  }

  return (
    <>
      <button ref={trigger} type="button" className="btn btn-secondary btn-sm composer-tool-btn pass-time-trigger" disabled={disabled}
        aria-label="Pass time" title="Let story time go by" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}>
        <Clock size={15} aria-hidden />
        <span className="composer-tool-label">Pass time</span>
      </button>
      {createPortal(
        <Presence>{open && !disabled && <div ref={menu} id={menuId} className="composer-more-menu pass-time-menu m-pop m-pop-bl" role="menu" aria-label="Pass time"
          style={{ ...spot, width: MENU_WIDTH }} onKeyDown={onMenuKey}>
          {SPANS.map((s) => (
            <button key={s.id} type="button" role="menuitem" tabIndex={-1} className="composer-more-item pass-time-item"
              onClick={() => { close(true); onPass(s.id); }}>
              {s.label}
            </button>
          ))}
        </div>}</Presence>,
        document.body,
      )}
    </>
  );
}
