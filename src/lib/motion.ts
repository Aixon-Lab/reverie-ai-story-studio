/**
 * Motion tokens for code. CSS twins live in src/styles/motion.css — change both.
 * The rules (what moves how, and what must never move) are written at the top of that file.
 *
 * `linear()` strings are critically damped springs sampled into CSS: they start
 * moving on the first frame and settle without overshoot.
 */

export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** Critically damped spring, sampled. Pair with the matching duration. */
export const SPRING_CURVE =
  'linear(0, 0.006 1.2%, 0.023 2.5%, 0.047 3.8%, 0.084 5.2%, 0.159 7.8%, 0.367 14%, 0.461 17%, 0.56 20.5%, 0.639 23.8%, 0.707 27%, 0.768 30.5%, 0.817 34%, 0.859 37.8%, 0.898 42.2%, 0.928 47%, 0.953 52.5%, 0.971 58.8%, 0.991 74%, 1)';

/** Milliseconds, for Web Animations. */
export const MS = {
  /** fades of small things, exits of popovers */
  fast: 120,
  base: 160,
  slow: 220,
  /** size changes that are closing (spring-quick) */
  quick: 370,
  /** size changes, moving indicators, dialogs (spring-base) */
  spring: 510,
} as const;

/** framer-motion transitions. Stiffness/damping (not duration) so velocity survives interruption. */
export const spring = {
  press: { type: 'spring', stiffness: 987, damping: 62.8 },
  quick: { type: 'spring', stiffness: 632, damping: 50.3 },
  base: { type: 'spring', stiffness: 322, damping: 35.9 },
  large: { type: 'spring', stiffness: 195, damping: 27.9 },
} as const;

export const ease = [0.23, 1, 0.32, 1] as const;

export const fade = {
  fast: { duration: MS.fast / 1000, ease },
  base: { duration: MS.base / 1000, ease },
  slow: { duration: MS.slow / 1000, ease },
} as const;

export function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A row about to be removed closes its space first. `axis` is the direction its
 * neighbours will travel. Call the returned function if it turns out to stay.
 */
export async function collapse(el: Element | null | undefined, axis: 'y' | 'x' = 'y'): Promise<() => void> {
  if (!(el instanceof HTMLElement) || typeof el.animate !== 'function' || reducedMotion()) return () => {};
  const parent = el.parentElement ? getComputedStyle(el.parentElement) : null;
  const gap = parseFloat((axis === 'y' ? parent?.rowGap : parent?.columnGap) ?? '') || 0;
  const closed: Keyframe = axis === 'y'
    ? { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginTop: '0px', marginBottom: `${-gap}px`, opacity: 0, overflow: 'clip' }
    : { width: '0px', minWidth: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '0px', marginRight: `${-gap}px`, opacity: 0, overflow: 'clip' };
  const open: Keyframe = axis === 'y'
    ? { height: `${el.offsetHeight}px`, opacity: 1, overflow: 'clip' }
    : { width: `${el.offsetWidth}px`, opacity: 1, overflow: 'clip' };
  el.inert = true;
  const closing = el.animate([open, closed], { duration: MS.base, easing: EASE_OUT, fill: 'forwards' });
  await closing.finished.catch(() => {});
  return () => { closing.cancel(); el.inert = false; };
}
