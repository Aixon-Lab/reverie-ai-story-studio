import { useEffect, useState } from 'react';

/**
 * Phone / tablet chrome.
 * 1100px covers the classic 980px “viewport meta ignored” layout width.
 * `(hover: none) and (pointer: coarse)` catches real phones even when the
 * layout viewport is reported wider than the screen.
 */
export const MOBILE_QUERY = '(max-width: 1100px), (hover: none) and (pointer: coarse)';
export const MOBILE_MAX_PX = 1100;

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export function useIsMobile(): boolean {
  const mq = useMediaQuery(MOBILE_QUERY);
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= MOBILE_MAX_PX,
  );
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth <= MOBILE_MAX_PX);
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return mq || narrow;
}

/** Dev-only: `?layoutqa=1` renders chrome without unlocking the vault (API stays locked). */
export function isLayoutQa(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search).has('layoutqa');
  if (q) sessionStorage.setItem('reverie-layoutqa', '1');
  return q || sessionStorage.getItem('reverie-layoutqa') === '1';
}
