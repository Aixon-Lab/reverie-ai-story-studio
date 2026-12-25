/** One setting per row: what it does on the left, its control on the right. */
import type { ReactNode } from 'react';
import { Range } from '../Range';

export function SettingRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text"><b>{label}</b>{hint && <p>{hint}</p>}</div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}

export function ToggleRow({ label, hint, checked, onChange }: {
  label: string; hint?: ReactNode; checked: boolean; onChange: (on: boolean) => void;
}) {
  return (
    <label className="set-row is-toggle">
      <span className="set-row-text"><b>{label}</b>{hint && <span>{hint}</span>}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

const PACE = [1, 2, 4, 6, 10, 20];

/** The usual paces as one segmented control, with the slider for anything between. */
export function PaceControl({ value, note, onChange }: { value: number; note?: string; onChange: (n: number) => void }) {
  return (
    <div className="set-stack">
      <div className="segmented" role="group" aria-label="Messages between passes">
        {PACE.map((n) => (
          <button
            key={n}
            type="button"
            className={value === n ? 'is-on' : ''}
            aria-pressed={value === n}
            title={n === 1 ? 'A pass on every message: most responsive, most expensive' : `A pass every ${n} messages`}
            onClick={() => onChange(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <label className="set-slider">
        <span>Every <b>{value === 1 ? 'message' : `${value} messages`}</b>{note && <em>{note}</em>}</span>
        <Range min={1} max={40} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      </label>
    </div>
  );
}

export function ShareControl({ value, max, onChange }: { value: number; max: number; onChange: (share: number) => void }) {
  const top = Math.round(max * 100);
  return (
    <label className="set-slider">
      <span>Up to <b>{Math.round(value * 100)}%</b> <em>{top}% is the most allowed</em></span>
      <Range min={0} max={top} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} />
    </label>
  );
}
