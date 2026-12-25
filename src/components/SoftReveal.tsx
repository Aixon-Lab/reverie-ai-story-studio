/**
 * Open and close for anything that takes up room in the layout: error lines,
 * banners, status strips, expanders. It animates the space as well as the ink,
 * including the parent's flex/grid gap, so neighbours glide instead of jumping.
 * Content that changes size while open glides too.
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MS, SPRING_CURVE, reducedMotion } from '../lib/motion';
import { HEIGHT_ANIMATION, smoothHeight } from './motion/smoothHeight';

export function SoftReveal({
  show,
  children,
  className = '',
  /** Extra bottom padding while open (moves with the height). */
  gap = 0,
  /** Content is streaming: once open, grow with it rather than springing after it. */
  still = false,
}: {
  show: boolean;
  children: ReactNode;
  className?: string;
  gap?: number;
  still?: boolean;
}) {
  const last = useRef<ReactNode>(null);
  const node = useRef<HTMLDivElement>(null);
  const running = useRef<Animation | null>(null);
  // Open on first mount is simply there: only changes move.
  const first = useRef(show);
  const [, redraw] = useState(0);
  if (show) last.current = children;
  const mounted = show || !!last.current;

  useLayoutEffect(() => {
    const el = node.current;
    if (!el) return;
    if (first.current && show) return;
    first.current = false;
    const from = running.current ? el.offsetHeight : show ? 0 : el.offsetHeight;
    const opacity = running.current ? getComputedStyle(el).opacity : show ? '0' : '1';
    running.current?.cancel();
    running.current = null;
    el.inert = !show;
    const gone = () => {
      last.current = null;
      redraw((n) => n + 1);
    };
    if (reducedMotion() || typeof el.animate !== 'function') {
      if (!show) gone();
      return;
    }
    // A collapsed child still earns its parent's gap; cancel it at the closed end.
    const parent = el.parentElement;
    const style = parent ? getComputedStyle(parent) : null;
    const stacked = !!style && (style.display.includes('grid') || (style.display.includes('flex') && style.flexDirection.startsWith('column')));
    const space = stacked ? parseFloat(style!.rowGap) || 0 : 0;
    const side = el.previousElementSibling ? 'marginTop' : el.nextElementSibling ? 'marginBottom' : null;
    const closed: Keyframe = { height: '0px', opacity: 0, overflow: 'hidden', ...(space && side ? { [side]: `${-space}px` } : {}) };
    const current: Keyframe = { height: `${from}px`, opacity, overflow: 'hidden', ...(space && side ? { [side]: '0px' } : {}) };
    const to = el.offsetHeight;
    const animation = show
      ? el.animate(
          [from ? current : closed, { ...current, height: `${to}px`, opacity: 1 }],
          { duration: MS.spring, easing: SPRING_CURVE, id: HEIGHT_ANIMATION },
        )
      : el.animate([current, closed], { duration: MS.quick, easing: SPRING_CURVE, id: HEIGHT_ANIMATION, fill: 'forwards' });
    running.current = animation;
    // Content can grow while we travel (streaming text, a late image): keep
    // aiming at its real height, so the end never clips or snaps.
    const inner = el.firstElementChild as HTMLElement | null;
    const follow = show && inner && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        const next = inner.offsetHeight;
        if (running.current !== animation || !next) return;
        (animation.effect as KeyframeEffect | null)?.setKeyframes?.([from ? current : closed, { ...current, height: `${next}px`, opacity: 1 }]);
      })
      : null;
    if (inner) follow?.observe(inner);
    animation.oncancel = () => follow?.disconnect();
    animation.onfinish = () => {
      follow?.disconnect();
      if (running.current !== animation) return;
      running.current = null;
      if (!show) gone();
    };
  }, [show]);

  // After the effect above on first open, so entering has a single owner.
  const attach = useCallback((el: HTMLDivElement | null) => {
    node.current = el;
    const stop = smoothHeight(el);
    return () => {
      stop?.();
      node.current = null;
    };
  }, []);

  if (!mounted) return null;
  return (
    <div ref={attach} data-still={still || undefined} className={`soft-reveal${className ? ` ${className}` : ''}`}>
      <div className="soft-reveal-inner" style={gap ? { paddingBottom: gap } : undefined}>
        {show ? children : last.current}
      </div>
    </div>
  );
}
