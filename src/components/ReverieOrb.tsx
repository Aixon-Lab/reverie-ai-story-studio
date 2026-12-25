/**
 * Reverie Assistant: the button that can be pulled out of the top bar, and its
 * one window. Conversations and tagged edits open in the same window, which
 * starts by the button and can be dragged anywhere by its header.
 */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { TAG_THREAD } from '@shared/assistant';
import { IconAi } from './Icons';
import { MS, fade, spring } from '../lib/motion';
import { useApp } from '../store';
import { useTags } from '../lib/tags';
import { AssistantPanel } from './assistant/AssistantPanel';
import { describeView } from './assistant/screen';
import { useAssistant } from './assistant/useAssistant';
import './assistant/assistant.css';
import {
  clampDrag,
  dockedOrigin,
  DRAG_THRESHOLD,
  hitDock,
  ORB_DOCKED,
  ORB_FLOAT,
  placePopup,
  positionOnEdge,
  snapFromPoint,
  type SnapEdge,
} from '../lib/assistantSnap';
import { loadChrome, saveChrome, type AssistantChrome } from '../lib/assistantPersist';
import { useIsMobile } from '../lib/useMediaQuery';

const POP_W = 384;
const POP_H = 580;
const BIG_W = 1040;
const BIG_H = 820;

export function ReverieOrb() {
  const location = useLocation();
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();

  const [chrome, setChrome] = useState<AssistantChrome>(loadChrome);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [overDock, setOverDock] = useState(false);
  const [dockRect, setDockRect] = useState<DOMRect | null>(null);
  const [vw, setVw] = useState(() => window.innerWidth);
  const [vh, setVh] = useState(() => window.innerHeight);
  /** Where the window is while it is being dragged. */
  const [moving, setMoving] = useState<{ x: number; y: number } | null>(null);
  const [bigAt, setBigAt] = useState<{ x: number; y: number } | null>(null);
  const assistant = useAssistant(open);
  const { busy, stop, go } = assistant;

  const drag = useRef<{
    pointerId: number;
    ox: number;
    oy: number;
    sx: number;
    sy: number;
    moved: boolean;
  } | null>(null);
  const orbRef = useRef<HTMLButtonElement>(null);

  const size = chrome.docked && !dragging ? ORB_DOCKED : ORB_FLOAT;

  const measureDock = useCallback(() => {
    const el = document.getElementById('reverie-dock');
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    setDockRect(previous => previous && previous.left === rect.left && previous.top === rect.top
      && previous.width === rect.width && previous.height === rect.height ? previous : rect);
    return rect;
  }, []);

  useLayoutEffect(() => {
    measureDock();
    const el = document.getElementById('reverie-dock');
    if (!el) return;
    const ro = new ResizeObserver(() => measureDock());
    const bar = el.closest('header') ?? el.parentElement!;
    const observe = () => {
      ro.disconnect();
      ro.observe(bar);
      Array.from(bar.children).forEach(child => ro.observe(child));
      measureDock();
    };
    observe();
    const mutations = new MutationObserver(observe);
    mutations.observe(bar, { childList: true, subtree: true, characterData: true });
    return () => { ro.disconnect(); mutations.disconnect(); };
  }, [measureDock]);

  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
      measureDock();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measureDock]);

  useEffect(() => {
    if (!isMobile || chrome.docked) return;
    setChrome((c) => ({ ...c, docked: true }));
  }, [isMobile, chrome.docked]);

  useEffect(() => { saveChrome(chrome); }, [chrome]);

  useEffect(() => {
    const el = document.getElementById('reverie-dock');
    if (!el) return;
    el.classList.toggle('is-occupied', chrome.docked && !dragging);
    el.classList.toggle('is-hot', overDock);
    el.classList.toggle('is-empty', !chrome.docked || dragging);
  }, [chrome.docked, dragging, overDock]);

  const restPos = useMemo(() => {
    if (chrome.docked && dockRect) return dockedOrigin(dockRect, size);
    return positionOnEdge(chrome.edge, chrome.t, vw, vh, size);
  }, [chrome.docked, chrome.edge, chrome.t, dockRect, size, vw, vh]);

  const pos = dragging && dragPos ? dragPos : restPos;

  const preview = useMemo(() => {
    if (!dragging || !dragPos) return null;
    if (overDock && dockRect) return dockedOrigin(dockRect, ORB_DOCKED);
    return snapFromPoint(dragPos.x + size / 2, dragPos.y + size / 2, vw, vh, ORB_FLOAT);
  }, [dragging, dragPos, overDock, dockRect, size, vw, vh]);

  const popPlace = useMemo(() => {
    const edge: SnapEdge = chrome.docked ? 'right' : chrome.edge;
    return placePopup({
      edge,
      orbX: pos.x,
      orbY: pos.y,
      orbSize: size,
      popW: Math.min(POP_W, vw - 16),
      popH: Math.min(POP_H, vh - 24),
      vw,
      vh,
    });
  }, [chrome.docked, chrome.edge, pos.x, pos.y, size, vw, vh]);

  // Tagging a message opens the same window on the tag thread.
  const asked = useTags((t) => t.asked);
  const answered = useRef(asked);
  useEffect(() => {
    if (asked === answered.current) return;
    answered.current = asked;
    setOpen(true);
    if (assistant.current !== TAG_THREAD) void go(TAG_THREAD);
  }, [asked, assistant.current, go]);
  const big = open && chrome.expanded;

  // It floats over the story and is worked with alongside it (tag, edit, save),
  // so a click elsewhere leaves it open. Esc, the X and the button close it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog or field inside already used it.
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (busy) {
        stop();
        return;
      }
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, stop]);

  const undockTo = useCallback((edge: SnapEdge, t: number) => {
    // The window comes along with the button.
    setChrome((c) => ({ ...c, docked: false, edge, t, at: null }));
  }, []);

  const finishDrag = useCallback((clientX: number, clientY: number) => {
    const session = drag.current;
    drag.current = null;
    setDragging(false);
    setDragPos(null);
    setOverDock(false);
    if (!session) return;

    // A click is not a dock drop — otherwise tapping the parked orb would
    // immediately re-dock and never open.
    const finalPos = clampDrag(session.sx + clientX - session.ox, session.sy + clientY - session.oy, vw, vh, ORB_FLOAT);
    const cx = finalPos.x + ORB_FLOAT / 2;
    const cy = finalPos.y + ORB_FLOAT / 2;
    const currentDock = measureDock();
    if (session.moved && currentDock && hitDock(cx, cy, currentDock)) {
      setChrome((c) => ({ ...c, docked: true, at: null }));
      setOpen(false);
      return;
    }
    if (!session.moved) {
      setOpen((v) => !v);
      return;
    }
    const snap = snapFromPoint(cx, cy, vw, vh, ORB_FLOAT);
    undockTo(snap.edge, snap.t);
  }, [measureDock, undockTo, vw, vh]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    measureDock();
    const bounds = e.currentTarget.getBoundingClientRect();
    drag.current = {
      pointerId: e.pointerId,
      ox: e.clientX,
      oy: e.clientY,
      sx: bounds.left + (bounds.width - ORB_FLOAT) / 2,
      sy: bounds.top + (bounds.height - ORB_FLOAT) / 2,
      moved: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const session = drag.current;
    if (!session || e.pointerId !== session.pointerId) return;
    const dx = e.clientX - session.ox;
    const dy = e.clientY - session.oy;
    if (!session.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    session.moved = true;
    setDragging(true);
    const next = clampDrag(session.sx + dx, session.sy + dy, vw, vh, ORB_FLOAT);
    setDragPos(next);
    const currentDock = measureDock();
    setOverDock(!!currentDock && hitDock(next.x + ORB_FLOAT / 2, next.y + ORB_FLOAT / 2, currentDock));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (drag.current && e.pointerId !== drag.current.pointerId) return;
    finishDrag(e.clientX, e.clientY);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (drag.current && e.pointerId !== drag.current.pointerId) return;
    drag.current = null;
    setDragging(false);
    setDragPos(null);
    setOverDock(false);
  };

  const chats = useApp((st) => st.chats);
  const characters = useApp((st) => st.characters);
  const drawer = useApp((st) => st.openDrawer);
  const view = describeView(location.pathname, { chats, characters }, drawer);

  const winW = big ? (isMobile ? vw - 12 : Math.min(BIG_W, vw - 32)) : Math.min(POP_W, vw - 16);
  const winH = big ? (isMobile ? vh - 12 : Math.min(BIG_H, vh - 32)) : Math.min(POP_H, vh - 24);
  const keep = (p: { x: number; y: number }) => ({ x: Math.max(6, Math.min(vw - winW - 6, p.x)), y: Math.max(6, Math.min(vh - winH - 6, p.y)) });
  /** Where the user put the window. Until they move it, it sits by the button, or in the middle when large. */
  const winAt = moving ?? (big ? bigAt : chrome.at);
  const winPos = keep(winAt ?? (big ? { x: (vw - winW) / 2, y: (vh - winH) / 2 } : { x: popPlace.left, y: popPlace.top }));
  const place = { left: winPos.x, top: winPos.y, width: winW, height: winH };
  // The frame only travels when it is made larger or smaller. Dragging it and
  // resizing the browser track one to one.
  const [travelling, setTravelling] = useState(false);
  useEffect(() => {
    if (!travelling) return;
    const t = setTimeout(() => setTravelling(false), MS.spring);
    return () => clearTimeout(t);
  }, [travelling, big]);
  const frameMove = travelling && !moving ? spring.base : { duration: 0 };

  /** The window moves by its header. */
  const onHeadDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button, input')) return;
    const head = e.currentTarget; const id = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let to: { x: number; y: number } | null = null;
    head.setPointerCapture(id);
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      if (!to && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 4) return;
      to = keep({ x: winPos.x + m.clientX - start.x, y: winPos.y + m.clientY - start.y });
      setMoving(to);
    };
    const end = (u: PointerEvent) => {
      if (u.pointerId !== id) return;
      head.removeEventListener('pointermove', move); head.removeEventListener('lostpointercapture', end);
      setMoving(null);
      if (!to) return;
      if (big) setBigAt(to); else setChrome((c) => ({ ...c, at: to }));
    };
    head.addEventListener('pointermove', move); head.addEventListener('lostpointercapture', end);
    e.preventDefault();
  };

  const instant = dragging || reduced;

  const orb = (
    <>
      {dragging && preview && (
        <div
          className="reverie-orb-ghost"
          style={{
            left: preview.x,
            top: preview.y,
            width: overDock ? ORB_DOCKED : ORB_FLOAT,
            height: overDock ? ORB_DOCKED : ORB_FLOAT,
          }}
          aria-hidden
        />
      )}
      <motion.button
        ref={orbRef}
        type="button"
        className={`reverie-orb${chrome.docked && !dragging ? ' is-docked' : ''}${open ? ' is-open' : ''}${busy ? ' is-live' : ''}${dragging ? ' is-dragging' : ''}`}
        aria-label={chrome.docked ? 'Ask Reverie' : 'Reverie Assistant'}
        title={chrome.docked ? 'Ask Reverie' : 'Reverie Assistant. Drag to an edge, or drop on the dock to put away'}
        aria-expanded={open}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onClick={e => { if (e.detail === 0) setOpen(v => !v); }}
        initial={false}
        animate={{
          left: pos.x,
          top: pos.y,
          width: size,
          height: size,
        }}
        transition={instant ? { duration: 0 } : spring.quick}
      >
        <span className="reverie-orb-ring" />
        <span className="reverie-orb-face">
          <IconAi size={chrome.docked && !dragging ? 15 : 22} />
        </span>
      </motion.button>
    </>
  );

  const popup = (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`reverie-desk glass-float${big ? ' is-big' : ''}${big && !isMobile && winW > 720 ? ' is-wide' : ''}`}
          role="dialog"
          aria-label="Reverie Assistant"
          style={{
            // Hidden rather than closed while the button is dragged, so nothing typed is lost.
            visibility: dragging ? 'hidden' : undefined,
            transformOrigin: big || winAt ? '50% 50%' : `${popPlace.originX} ${popPlace.originY}`,
          }}
          initial={reduced ? { ...place, opacity: 0 } : { ...place, opacity: 0, scale: 0.94, y: 8 }}
          animate={{ ...place, opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0, transition: fade.fast } : { opacity: 0, scale: 0.97, y: 6, transition: fade.fast }}
          transition={reduced
            ? { default: fade.fast, left: { duration: 0 }, top: { duration: 0 }, width: { duration: 0 }, height: { duration: 0 } }
            : { default: spring.quick, opacity: fade.base, left: frameMove, top: frameMove, width: frameMove, height: frameMove }}
        >
          <AssistantPanel
            a={assistant}
            view={view}
            wide={big && !isMobile && winW > 720}
            big={big}
            onBig={() => { setTravelling(true); setBigAt(null); setChrome((c) => ({ ...c, expanded: !big })); }}
            onClose={() => setOpen(false)}
            onHeadDown={onHeadDown}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') return null;
  if (chrome.docked && !dockRect && !dragging) {
    return createPortal(popup, document.body);
  }

  return createPortal(
    <div className="reverie-layer">
      {orb}
      {popup}
    </div>,
    document.body,
  );
}
