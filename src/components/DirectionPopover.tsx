/** Direction popup — steer the next beat with intensity (charactus-style, Analogue chrome). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useIsMobile } from '../lib/useMediaQuery';
import type { DirectorState } from '@shared/types';
import { GlobeLoader } from './GlobeLoader';
import { Presence } from './motion/Presence';
import { SoftReveal } from './SoftReveal';

const PREFER: { id: NonNullable<DirectorState['prefer']>; label: string }[] = [
  { id: 'pursue', label: 'Pursue' },
  { id: 'repair', label: 'Repair' },
  { id: 'confront', label: 'Confront' },
  { id: 'conceal', label: 'Conceal' },
  { id: 'withdraw', label: 'Withdraw' },
  { id: 'test', label: 'Test' },
  { id: 'endure', label: 'Endure' },
  { id: 'enjoy', label: 'Enjoy' },
];

export function DirectionPopover({
  open,
  onClose,
  initial,
  onApply,
  initialPrefer,
  anchorRef,
}: {
  open: boolean;
  onClose: () => void;
  initial?: DirectorState['nudge'];
  onApply: (nudge: {
    text: string;
    intensity: 1 | 2 | 3 | 4 | 5;
    prefer?: DirectorState['prefer'];
  }) => Promise<void>;
  initialPrefer?: DirectorState['prefer'];
  anchorRef?: React.RefObject<HTMLElement | null>;
}) {
  const [text, setText] = useState(initial?.text ?? '');
  const [intensity, setIntensity] = useState<1 | 2 | 3 | 4 | 5>(initial?.intensity ?? 3);
  const [prefer, setPrefer] = useState<DirectorState['prefer']>(initialPrefer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isMobile = useIsMobile();
  const panelRef = useRef<HTMLDivElement>(null);

  // Reset only when the saved direction changes: closing by a stray click keeps
  // what was typed, and Cancel is the way to throw it away.
  function reset() {
    setText(initial?.text ?? '');
    setIntensity(initial?.intensity ?? 3);
    setPrefer(initialPrefer);
    setError('');
  }
  useEffect(reset, [initial?.text, initial?.intensity, initialPrefer]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (anchorRef?.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchorRef]);

  // Hung from its button's right edge, it slides under the sidebar once a side
  // panel narrows the chat. Push it back inside whatever clips it.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const panel = panelRef.current;
      const chat = panel?.closest('.chat-column');
      if (!panel || !chat) return;
      panel.style.marginRight = '';
      const short = chat.getBoundingClientRect().left + 12 - (panel.getBoundingClientRect().right - panel.offsetWidth);
      if (short > 0) panel.style.marginRight = `${-short}px`;
    };
    place();
    const chat = panelRef.current?.closest('.chat-column');
    if (!chat) return;
    const watch = new ResizeObserver(place);
    watch.observe(chat);
    return () => watch.disconnect();
  }, [open]);

  const panel = (
    <div className={`direction-pop glass-float ${isMobile ? 'is-sheet m-sheet-bottom' : 'm-pop m-pop-tr'}`} ref={panelRef} role="dialog" aria-label="Story direction">
      <p className="field-label" style={{ marginBottom: 8 }}>Where should the story go?</p>
      <textarea
        className="textarea"
        rows={3}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. She notices the letter under the door — don't ignore it"
      />
      <div className="director-intensity" style={{ marginTop: 12 }}>
        <span className="t-caption">Intensity</span>
        {([1, 2, 3, 4, 5] as const).map((i) => (
          <button
            key={i}
            type="button"
            className="intensity-dot"
            data-on={i <= intensity || undefined}
            onClick={() => setIntensity(i)}
            aria-label={`Intensity ${i}`}
          />
        ))}
        <span className="t-caption">
          {intensity <= 2 ? 'Soft nudge' : intensity <= 4 ? 'Push soon' : 'Force now'}
        </span>
      </div>
      <p className="field-label" style={{ marginTop: 12 }}>Reach for (optional)</p>
      <div className="director-prefer">
        {PREFER.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`chip${prefer === p.id ? ' active' : ''}`}
            onClick={() => setPrefer(prefer === p.id ? undefined : p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <SoftReveal show={!!error}>
        <p className="t-caption chat-save-state is-danger" role="alert" style={{ marginTop: 10 }}>{error}</p>
      </SoftReveal>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { reset(); onClose(); }}>Cancel</button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!text.trim() || busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await onApply({ text: text.trim(), intensity, prefer });
              onClose();
            } catch (err: any) {
              setError(`Not applied: ${err?.message ?? 'no connection'}. Try again.`);
            } finally {
              setBusy(false);
            }
          }}
        >
          <span className="m-stack">
            <span data-off={busy ? true : undefined}>Apply Direction</span>
            <span data-off={busy ? undefined : true}><GlobeLoader size={13} /> Applying…</span>
          </span>
        </button>
      </div>
    </div>
  );
  const shown = <Presence>{open && panel}</Presence>;
  return isMobile ? createPortal(shown, document.body) : shown;
}
