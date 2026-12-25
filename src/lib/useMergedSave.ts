/**
 * Saves settings changes once the hand stops moving. A dragged slider or two quick
 * switches become one request, so an early save can never land after a later one.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';

export function useMergedSave<T extends object>(save: (patch: T) => Promise<void>, delay = 250) {
  const latest = useRef(save);
  useEffect(() => { latest.current = save; });
  const waiting = useRef<{ patch: T; run: (patch: T) => Promise<void> } | null>(null);
  const timer = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const next = waiting.current;
    waiting.current = null;
    if (next) queue.current = queue.current.then(() => next.run(next.patch)).catch(() => {});
  }, []);

  // Leaving the page keeps the last change.
  useEffect(() => flush, [flush]);

  // `flush` sends what is waiting now, for blur.
  return useMemo(() => Object.assign((patch: T) => {
    waiting.current = { patch: { ...waiting.current?.patch, ...patch } as T, run: latest.current };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, delay);
  }, { flush }), [delay, flush]);
}
