/**
 * One highlight that travels between tabs or segments instead of jumping.
 *
 *   const tabs = useSlidingIndicator();
 *   <nav ref={tabs} className="my-tabs m-underline">
 *
 * `m-underline` draws a line, `m-pill` a filled background; both are positioned
 * from CSS variables set here. The selected child is whatever carries
 * aria-selected / aria-pressed / aria-current, or `is-active` / `is-on`.
 */
import { useCallback } from 'react';

const SELECTED = ':scope > :is([aria-selected="true"], [aria-pressed="true"], [aria-current="page"], .is-active, .is-on, .is-selected)';

export function slidingIndicator(el: HTMLElement | null) {
  if (!el) return;
  let placed = false;
  const place = () => {
    const on = el.querySelector<HTMLElement>(SELECTED);
    if (!on || !on.offsetWidth) {
      el.style.setProperty('--ind-o', '0');
      placed = false;
      return;
    }
    // The first placement appears where it belongs rather than flying in.
    el.classList.toggle('m-ind-ready', placed);
    el.style.setProperty('--ind-x', `${on.offsetLeft}px`);
    el.style.setProperty('--ind-y', `${on.offsetTop}px`);
    el.style.setProperty('--ind-w', `${on.offsetWidth}px`);
    el.style.setProperty('--ind-h', `${on.offsetHeight}px`);
    el.style.setProperty('--ind-o', '1');
    placed = true;
  };
  place();
  const mutations = new MutationObserver(place);
  mutations.observe(el, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'aria-selected', 'aria-pressed', 'aria-current'],
  });
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
  sizes?.observe(el);
  Array.from(el.children).forEach((c) => sizes?.observe(c));
  return () => {
    mutations.disconnect();
    sizes?.disconnect();
  };
}

export function useSlidingIndicator() {
  return useCallback((el: HTMLElement | null) => slidingIndicator(el), []);
}
