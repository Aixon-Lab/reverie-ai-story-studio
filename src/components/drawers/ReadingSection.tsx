/** Appearance > Reading: how story text is set. The sample is the real message renderer. */
import { BookOpen, RotateCcw } from 'lucide-react';
import type { AppearanceSettings, MessageStyleRule } from '@shared/types';
import { DEFAULT_MESSAGE_STYLE_RULES, ensureForcedMessageStyle } from '@shared/engine/messageStyle';
import { useApp } from '../../store';
import { useMergedSave } from '../../lib/useMergedSave';
import { STORY_FONTS, STORY_SIZES } from '../../lib/storyFont';
import { FormattedMessage } from '../FormattedMessage';

const SAMPLE = `*I set the lamp down and read the letter again. Nothing in it has changed, and still I look.*

"I told you I would wait." *I fold it along the old crease and hold it out.* "All of it, as agreed." _Please say it is enough._`;

/** Swatches in one row are equally bright on the default grey, so any of them reads as well as the default. */
const STORY_COLORS = [
  { id: 'style-dialogue', label: 'Dialogue', tints: { 'Soft white': '#dfe0dd', Sand: '#ecdec6', Blue: '#cbe3f4', Rose: '#f8d8da', Lime: '#d9e3cb' } },
  { id: 'style-action', label: 'Actions', tints: { Lime: '#c3d4ab', Grey: '#cccccc', Sand: '#e3caa2', Blue: '#aad3f1', Rose: '#f5c0c3' } },
  { id: 'style-thought', label: 'Thoughts', tints: { Lime: '#b3c29e', Grey: '#bcbcbc', Sand: '#ceba99', Blue: '#9fc1d9', Rose: '#ddb2b4' } },
];
const defaultColor = (id: string) => DEFAULT_MESSAGE_STYLE_RULES.find((r) => r.id === id)!.color;

const savedRules = () => ensureForcedMessageStyle(useApp.getState().settings?.messageStyle).rules;
const recolored = (colors: Record<string, string>) =>
  ({ rules: savedRules().map((r) => (colors[r.id] ? { ...r, color: colors[r.id] } : r)) });

function Choice<T extends string | number>({ label, value, options, onPick }: {
  label: string; value: T; options: readonly { value: T; label: string }[]; onPick: (v: T) => void;
}) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" className={o.value === value ? 'is-on' : ''}
            aria-pressed={o.value === value} onClick={() => onPick(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReadingSection({ background }: { background: string }) {
  const { settings, saveSettings } = useApp();
  const saveColors = useMergedSave<Record<string, string>>((colors) => saveSettings({ messageStyle: recolored(colors) }));
  if (!settings) return null;
  const look = settings.appearance ?? {};
  const font = look.storyFont ?? 'geist';
  const rules = ensureForcedMessageStyle(settings.messageStyle).rules;
  const slant = rules.find((r) => r.role === 'action')?.fontStyle ?? 'normal';

  const setLook = (patch: Partial<AppearanceSettings>) =>
    void saveSettings((s) => ({ appearance: { ...s.appearance, ...patch } }));
  const setSlant = (fontStyle: MessageStyleRule['fontStyle']) =>
    void saveSettings(() => ({ messageStyle: { rules: savedRules().map((r) => (r.role === 'action' ? { ...r, fontStyle } : r)) } }));

  // Shown at once; saved when the hand stops, so dragging in the picker stays smooth.
  const paint = (colors: Record<string, string>) => {
    const now = useApp.getState().settings;
    if (now) useApp.setState({ settings: { ...now, messageStyle: recolored(colors) } });
    saveColors(colors);
  };
  const colorOf = (id: string) => (rules.find((r) => r.id === id)?.color ?? defaultColor(id)).toLowerCase();
  const isDefault = STORY_COLORS.every(({ id }) => colorOf(id) === defaultColor(id));

  return (
    <section className="appearance-section">
      <div className="appearance-section-head">
        <BookOpen size={15} strokeWidth={1.8} />
        <h3 className="t-section" style={{ margin: 0 }}>Reading</h3>
      </div>
      <div className="appearance-preview" style={{ background }}>
        <FormattedMessage text={SAMPLE} />
      </div>
      <Choice label="Typeface" value={font} onPick={(storyFont) => setLook({ storyFont })}
        options={STORY_FONTS.map((f) => ({ value: f.id, label: f.label }))} />
      <p className="t-caption">{STORY_FONTS.find((f) => f.id === font)?.hint}</p>
      <Choice label="Text size" value={look.storySize ?? 16} onPick={(storySize) => setLook({ storySize })}
        options={STORY_SIZES.map((n) => ({ value: n, label: String(n) }))} />
      <Choice label="Action text" value={slant} onPick={setSlant}
        options={[{ value: 'normal', label: 'Upright' }, { value: 'italic', label: 'Slanted' }]} />
      <div className="appearance-section-head" style={{ justifyContent: 'space-between', margin: 0 }}>
        <p className="field-label" style={{ margin: 0 }}>Text color</p>
        <button type="button" className="btn btn-ghost btn-sm" disabled={isDefault} title="Back to the default text colors"
          onClick={() => paint(Object.fromEntries(STORY_COLORS.map(({ id }) => [id, defaultColor(id)])))}>
          <RotateCcw size={14} /> Reset
        </button>
      </div>
      <div className="story-colors">
        {STORY_COLORS.map(({ id, label, tints }) => (
          <div key={id} className="story-color-row" role="group" aria-label={`${label} color`}>
            <span>{label}</span>
            {Object.entries(tints).map(([name, color]) => (
              <button key={name} type="button" className={`appearance-preset${colorOf(id) === color ? ' is-active' : ''}`}
                style={{ background: color }} title={name} aria-label={`${label}: ${name}`}
                aria-pressed={colorOf(id) === color} onClick={() => paint({ [id]: color })} />
            ))}
            <input type="color" className="appearance-color-swatch" value={colorOf(id)} title="Any color"
              aria-label={`${label}: any color`} onChange={(e) => paint({ [id]: e.target.value })} />
          </div>
        ))}
      </div>
    </section>
  );
}
