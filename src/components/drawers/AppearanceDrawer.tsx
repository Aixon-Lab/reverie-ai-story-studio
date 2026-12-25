/** Appearance — how the chat reads: story typeface, size, colors and background. */
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../store';
import { DrawerHeader } from './DrawerHost';
import { ReadingSection } from './ReadingSection';
import { Paintbrush, RotateCcw } from 'lucide-react';
import { useMergedSave } from '../../lib/useMergedSave';
import { useStatus } from './drawerKit';

const DEFAULT_CHAT_BG = '#121212';

/** Curated dark presets that stay readable with story text. */
const PRESETS: { label: string; color: string }[] = [
  { label: 'Grey (default)', color: DEFAULT_CHAT_BG },
  { label: 'Black', color: '#000000' },
  { label: 'Charcoal', color: '#0a0a0a' },
  { label: 'Slate', color: '#12151a' },
  { label: 'Navy', color: '#0b1220' },
  { label: 'Forest', color: '#0c1410' },
  { label: 'Wine', color: '#140c10' },
  { label: 'Warm', color: '#14100c' },
  { label: 'Plum', color: '#120f18' },
  { label: 'Graphite', color: '#1a1a1a' },
];

function normalizeHex(raw: string): string | null {
  const t = raw.trim();
  if (!t) return '';
  const withHash = t.startsWith('#') ? t : `#${t}`;
  // #rgb → #rrggbb
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toLowerCase();
  if (/^#[0-9a-fA-F]{8}$/.test(withHash)) return withHash.slice(0, 7).toLowerCase();
  return null;
}

function toColorInputValue(hex: string | undefined): string {
  const n = normalizeHex(hex || DEFAULT_CHAT_BG);
  if (n === '' || n === null) return DEFAULT_CHAT_BG;
  return n;
}

export function AppearanceDrawer({ onClose }: { onClose: () => void }) {
  const { settings, saveSettings } = useApp();
  const saved = settings?.appearance?.chatBackground ?? '';
  const [hexDraft, setHexDraft] = useState(saved || DEFAULT_CHAT_BG);
  const [status, show] = useStatus();
  const save = useMergedSave<{ chatBackground: string }>(async ({ chatBackground }) => {
    try {
      await saveSettings((s) => ({ appearance: { ...s.appearance, chatBackground } }));
      show({ text: chatBackground ? 'Saved' : 'Reset to default' });
    } catch {
      /* the header shows the failure and offers Retry */
    }
  });

  useEffect(() => {
    setHexDraft(saved || DEFAULT_CHAT_BG);
  }, [saved]);

  const effective = useMemo(() => toColorInputValue(hexDraft), [hexDraft]);
  const isDefault = !saved || normalizeHex(saved) === DEFAULT_CHAT_BG;

  /** Shown at once, saved when the hand stops: dragging in the picker stays smooth. */
  function commit(next: string) {
    const normalized = normalizeHex(next);
    if (normalized === null) {
      show({ text: 'Use a hex color like #0a0a0a', tone: 'error' });
      return;
    }
    // Empty string and the default color both store as '' so theme CSS can fall back cleanly
    const chatBackground = !normalized || normalized === DEFAULT_CHAT_BG ? '' : normalized;
    const now = useApp.getState().settings;
    if (now) useApp.setState({ settings: { ...now, appearance: { ...now.appearance, chatBackground } } });
    setHexDraft(chatBackground || DEFAULT_CHAT_BG);
    save({ chatBackground });
  }

  if (!settings) return null;

  return (
    <>
      <DrawerHeader title="Appearance" onClose={onClose} status={status} />
      <div className="drawer-body">
        <ReadingSection background={effective} />

        <section className="appearance-section">
          <div className="appearance-section-head">
            <Paintbrush size={15} strokeWidth={1.8} />
            <h3 className="t-section" style={{ margin: 0 }}>Chat background</h3>
          </div>

          <div className="appearance-controls">
            <label className="field-label" htmlFor="chat-bg-color">Color</label>
            <div className="appearance-color-row">
              <input
                id="chat-bg-color"
                className="appearance-color-swatch"
                type="color"
                value={effective}
                onChange={(e) => commit(e.target.value)}
                title="Pick a color"
                aria-label="Chat background color"
              />
              <input
                className="input appearance-hex-input"
                value={hexDraft}
                spellCheck={false}
                placeholder={DEFAULT_CHAT_BG}
                aria-label="Chat background hex"
                onChange={(e) => setHexDraft(e.target.value)}
                onBlur={() => {
                  const n = normalizeHex(hexDraft);
                  if (n === null) {
                    setHexDraft(saved || DEFAULT_CHAT_BG);
                    return;
                  }
                  if (n !== normalizeHex(saved || DEFAULT_CHAT_BG)) commit(n);
                  else setHexDraft(n || DEFAULT_CHAT_BG);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isDefault}
                title="Reset to the default grey"
                onClick={() => commit('')}
              >
                <RotateCcw size={14} />
                Reset
              </button>
            </div>
          </div>

          <p className="field-label" style={{ marginTop: 14 }}>Presets</p>
          <div className="appearance-presets" role="list">
            {PRESETS.map((p) => {
              const active = effective === p.color.toLowerCase();
              return (
                <button
                  key={p.color}
                  type="button"
                  role="listitem"
                  className={`appearance-preset${active ? ' is-active' : ''}`}
                  style={{ background: p.color }}
                  title={`${p.label} · ${p.color}`}
                  aria-label={`${p.label} ${p.color}`}
                  aria-pressed={active}
                  onClick={() => commit(p.color)}
                />
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
