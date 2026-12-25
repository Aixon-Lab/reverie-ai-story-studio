import { useEffect, useRef, useState } from 'react';
import { SoftReveal } from './SoftReveal';
import { Range } from './Range';
import { api } from '../api';
/** Sampler sliders bound to the active preset. Reused in the Tune popover, chat rail, and Presets page. */
import type { Preset } from '@shared/types';
import { useApp } from '../store';

export type SamplerKey =
  | 'temperature' | 'top_p' | 'top_k' | 'min_p'
  | 'frequency_penalty' | 'presence_penalty' | 'repetition_penalty'
  | 'max_context' | 'max_tokens';

export const SAMPLERS: { key: SamplerKey; label: string; min: number; max: number; step: number; hint: string }[] = [
  { key: 'temperature', label: 'Temperature', min: 0, max: 2, step: 0.01, hint: 'Creativity / randomness. ~0.7–1.2 typical for roleplay.' },
  { key: 'top_p', label: 'Top P', min: 0, max: 1, step: 0.01, hint: 'Nucleus sampling cutoff.' },
  { key: 'top_k', label: 'Top K', min: 0, max: 200, step: 1, hint: 'Keep only the K most likely tokens. 0 = off.' },
  { key: 'min_p', label: 'Min P', min: 0, max: 1, step: 0.01, hint: 'Drop tokens below this relative probability. 0 = off.' },
  { key: 'frequency_penalty', label: 'Frequency Penalty', min: -2, max: 2, step: 0.01, hint: 'Penalize frequent tokens.' },
  { key: 'presence_penalty', label: 'Presence Penalty', min: -2, max: 2, step: 0.01, hint: 'Encourage new topics.' },
  { key: 'repetition_penalty', label: 'Repetition Penalty', min: 0.5, max: 2, step: 0.01, hint: '1.0 = off.' },
  { key: 'max_context', label: 'Max Context', min: 1024, max: 200000, step: 256, hint: 'Prompt token budget.' },
  { key: 'max_tokens', label: 'Max Tokens', min: 16, max: 16384, step: 16, hint: 'Hard reply length cap (tokens ≈ words). Sent to the model as a finish-under budget; shorter is fine.' },
];

const QUICK: SamplerKey[] = ['temperature', 'top_p', 'max_tokens'];

export function SamplerControls({ compact = false }: { compact?: boolean }) {
  const preset = useApp((s) => s.activePreset());
  const connection = useApp(s => s.settings?.textConnection);
  const [modelContext, setModelContext] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    setModelContext(null);
    if (connection) api.brain.limits({ provider: connection.provider, model: connection.model })
      .then(l => { if (current) setModelContext(l.contextTokens); }).catch(() => undefined);
    return () => { current = false; };
  }, [connection?.provider, connection?.model, connection?.baseUrl]);
  const patchPreset = useApp((s) => s.patchActivePreset);
  const commitPreset = useApp((s) => s.commitActivePreset);
  const setDrawer = useApp((s) => s.setDrawer);
  const [failed, setFailed] = useState(false);
  // Exactly what is being typed, per preset and field; parsed values go to the preset as you type.
  const [typed, setTyped] = useState<{ id: string; text: string } | null>(null);
  // Edits not yet confirmed saved. A save's reply replaces the preset, so they are put back on top.
  const unsaved = useRef<{ id: string; patch: Partial<Preset> }>({ id: '', patch: {} });
  const dirty = useRef(false);
  const patch = (p: Partial<Preset>) => {
    const id = preset?.id ?? '';
    unsaved.current = { id, patch: { ...(unsaved.current.id === id ? unsaved.current.patch : {}), ...p } };
    dirty.current = true;
    patchPreset(p);
  };
  const reapply = () => {
    const { id, patch: waiting } = unsaved.current;
    if (useApp.getState().activePreset()?.id === id) patchPreset(waiting);
  };
  async function commit() {
    dirty.current = false;
    const sent = { ...unsaved.current.patch };
    reapply();
    try {
      await commitPreset();
      // Keep only what changed again while this was in flight.
      unsaved.current.patch = Object.fromEntries(
        Object.entries(unsaved.current.patch).filter(([k, v]) => sent[k as keyof Preset] !== v),
      );
      if (Object.keys(unsaved.current.patch).length) { dirty.current = true; reapply(); }
      setFailed(false);
    } catch {
      dirty.current = true;
      setFailed(true);
    }
  }
  // Closing with a field still focused fires no blur.
  useEffect(() => () => {
    if (dirty.current) void useApp.getState().commitActivePreset().catch(() => undefined);
  }, []);

  if (!preset) {
    return (
      <p className="t-caption">
        No preset loaded.{' '}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrawer('preset')}>Choose a preset</button>
      </p>
    );
  }

  const field = (name: string, saved: string) => (typed?.id === `${preset.id}:${name}` ? typed.text : saved);
  const type = (name: string, text: string) => setTyped({ id: `${preset.id}:${name}`, text });
  const done = () => { setTyped(null); if (dirty.current) void commit(); };
  const badBias = field('bias', '').split('\n').filter((l) => l.trim() && !/^\s*.+?\s*=\s*-?\d+(?:\.\d+)?\s*$/.test(l)).length;

  const rows = compact ? SAMPLERS.filter((s) => QUICK.includes(s.key)) : SAMPLERS;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 12 : 16 }}>
      <SoftReveal show={failed}>
        <p className="t-caption drawer-error" role="alert">
          Preset changes are not saved.
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void commit()}>Retry</button>
        </p>
      </SoftReveal>
      {!compact && <label className="field-label" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <input type="checkbox" checked={preset.context_mode !== 'manual'} onChange={e => {
          patch({ context_mode: e.target.checked ? 'auto' : 'manual' });
          void commit();
        }} /> Automatically use the selected model's context window
      </label>}
      {rows.map((s) => {
        const automatic = s.key === 'max_context' && preset.context_mode !== 'manual';
        const value = automatic ? modelContext ?? preset.max_context : Number(preset[s.key as keyof Preset] ?? 0);
        return (
          <div key={s.key}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <label className="field-label" style={{ marginBottom: 0 }} title={s.hint}>{s.label}</label>
              <span className="slider-value">
                <input
                  aria-label={s.label}
                  disabled={automatic}
                  value={field(s.key, String(value))}
                  inputMode="decimal"
                  onChange={(e) => {
                    const text = e.target.value;
                    type(s.key, text);
                    if (text.trim() && Number.isFinite(Number(text))) patch({ [s.key]: Number(text) } as Partial<Preset>);
                  }}
                  onBlur={done}
                />
              </span>
            </div>
            <div className="slider-row" style={{ gridTemplateColumns: '1fr' }}>
              <Range
                disabled={automatic}
                aria-label={`${s.label} slider`}
                min={s.min} max={s.key === 'max_context' ? Math.max(value, modelContext ?? s.max) : s.max} step={s.step} value={value}
                onChange={(e) => patch({ [s.key]: Number(e.target.value) } as Partial<Preset>)}
                onMouseUp={() => commit()}
                onTouchEnd={() => commit()}
                onKeyUp={() => { if (dirty.current) void commit(); }}
              />
            </div>
          </div>
        );
      })}
      {!compact && (
        <>
          <p className="t-caption drawer-reserve">{modelContext ? <>Model context: {modelContext.toLocaleString()} tokens. Automatic mode expands or shrinks with the model. Manual mode adds your Max Context cap. Both reserve room for the reply and a safety margin.</> : null}</p>
          <div>
            <label className="field-label">Stop strings (one per line)</label>
            <textarea
              className="textarea"
              rows={3}
              value={field('stop', (preset.stop_strings ?? []).join('\n'))}
              onChange={(e) => {
                type('stop', e.target.value);
                patch({
                  stop_strings: e.target.value.split('\n').map((s) => s.trimEnd()).filter((s) => s.length > 0),
                });
              }}
              onBlur={done}
              placeholder={"END\n###"}
              spellCheck={false}
            />
          </div>
          <div>
            <label className="field-label">Logit bias (token=bias, one per line)</label>
            <textarea
              className="textarea"
              rows={3}
              value={field('bias', Object.entries(preset.logit_bias ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'))}
              onChange={(e) => {
                type('bias', e.target.value);
                const logit_bias: Record<string, number> = {};
                for (const line of e.target.value.split('\n')) {
                  const m = line.trim().match(/^(.+?)\s*=\s*(-?\d+(?:\.\d+)?)$/);
                  if (m) logit_bias[m[1]] = Number(m[2]);
                }
                patch({ logit_bias });
              }}
              onBlur={() => { if (!badBias) done(); else if (dirty.current) void commit(); }}
              placeholder={"the=-5"}
              spellCheck={false}
            />
            <SoftReveal show={badBias > 0}>
              <p className="t-caption" role="status" style={{ color: 'var(--danger)', paddingTop: 4 }}>
                {badBias} line{badBias === 1 ? ' is' : 's are'} not in token=number form and will not be saved.
              </p>
            </SoftReveal>
          </div>
        </>
      )}
    </div>
  );
}
