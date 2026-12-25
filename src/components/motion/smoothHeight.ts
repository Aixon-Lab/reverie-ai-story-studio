/**
 * Makes an element's height glide whenever its content changes it: an error
 * line appears, a step swaps, a list loads. Attach with a ref:
 *
 *   <div className="modal" ref={smoothHeight}>
 *
 * The layout is untouched at rest; only the trip between two natural heights is
 * animated. When something inside is already animating its own height (a
 * Reveal), this stands aside so there is only ever one owner of a size change.
 */
import { MS, SPRING_CURVE, reducedMotion } from '../../lib/motion';

export const HEIGHT_ANIMATION = 'motion-height';

export function smoothHeight(el: HTMLElement | null) {
  if (!el || typeof el.animate !== 'function' || typeof ResizeObserver === 'undefined') return;
  let rest = el.offsetHeight;
  let target = rest;
  let running: Animation | null = null;

  const childIsMoving = () =>
    el.getAnimations({ subtree: true }).some((a) => a.id === HEIGHT_ANIMATION && a !== running && a.playState === 'running');

  const check = () => {
    // Text that is streaming in grows as it arrives; a spring would only chase it.
    if (el.querySelector('[data-still]') || el.closest('[data-still]')) {
      running?.cancel();
      running = null;
      rest = target = el.offsetHeight;
      return;
    }
    const at = running ? el.offsetHeight : rest;
    const time = running?.currentTime ?? null;
    const previous = target;
    const was = running;
    running = null;
    was?.cancel();
    const to = el.offsetHeight;
    rest = target = to;
    // Hidden (display: none) or mounting: nothing to travel from.
    if (!at || !to || reducedMotion() || childIsMoving()) return;
    if (was && to === previous) {
      // Same destination: carry on from where it was.
      running = play(was.effect as KeyframeEffect);
      running.currentTime = time;
      return;
    }
    if (Math.abs(at - to) < 2) return;
    running = play(null, at, to);
  };

  const play = (effect: KeyframeEffect | null, from = 0, to = 0) => {
    // A scrolling box must keep scrolling; anything else is clipped while it moves.
    const clip = getComputedStyle(el).overflowY === 'visible' ? { overflow: 'clip' } : {};
    const frames: Keyframe[] = effect
      ? effect.getKeyframes()
      : [{ height: `${from}px`, ...clip }, { height: `${to}px`, ...clip }];
    const animation = el.animate(frames, { duration: MS.spring, easing: SPRING_CURVE, id: HEIGHT_ANIMATION });
    animation.onfinish = () => {
      if (running !== animation) return;
      running = null;
      rest = el.offsetHeight;
      // Content may have moved on while we travelled.
      if (Math.abs(rest - target) >= 2) {
        const end = target;
        target = rest;
        running = play(null, end, rest);
      }
    };
    return animation;
  };

  const mutations = new MutationObserver(check);
  mutations.observe(el, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'hidden', 'open', 'rows'],
  });
  // Catches what mutations cannot: images and fonts arriving, window reflow.
  const sizes = new ResizeObserver(() => {
    if (running) return;
    const now = el.offsetHeight;
    if (childIsMoving()) rest = target = now;
    else if (Math.abs(now - rest) >= 2) check();
  });
  sizes.observe(el);

  return () => {
    mutations.disconnect();
    sizes.disconnect();
    running?.cancel();
    running = null;
  };
}
