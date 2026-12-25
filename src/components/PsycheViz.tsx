/**
 * Charts for the Mind page.
 *
 * Every chart here answers one question and has a textual twin on the same
 * card (a table, a value column, a printed number), so a tooltip enhances but
 * never gates a value. Colour jobs follow the design system's one-accent rule:
 *
 *   identity  — never needed: each chart is a single series or a pair
 *   polarity  — chartreuse (draws them closer / good) ↔ danger red, gray midpoint
 *   magnitude — one neutral hue, light → dark
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BrainGraph, BrainGraphNode, BrainRelation } from '../api';
import { Presence } from './motion/Presence';

const ACCENT = '216, 255, 62';
const DANGER = '255, 93, 77';

/** Track width so SVG text stays at its real size instead of scaling with a viewBox. */
function useWidth<T extends HTMLElement>(fallback = 520) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(200, Math.floor(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const clamp = (v: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const signed = (v: number, digits = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;

// ---------- vitals ----------

/** `neutral`: a reading with no good or bad direction (growth is earned, not owed). */
export interface Vital { label: string; value: number; hint: string; invert?: boolean; neutral?: boolean }

/** KPI row. The fill carries severity; the track is the same hue, one step down. */
export function VitalsStrip({ vitals, lead }: { vitals: Vital[]; lead?: ReactNode }) {
  return (
    <div className="viz-vitals" role="list">
      {lead}
      {vitals.map((v) => {
        const pct = Math.round(clamp(v.value, 0, 1) * 100);
        const tone = v.neutral ? 'neutral' : v.invert
          ? (pct > 66 ? 'bad' : pct > 33 ? 'warn' : 'good')
          : (pct > 66 ? 'good' : pct > 33 ? 'warn' : 'bad');
        const word = tone === 'good' ? 'steady' : tone === 'warn' ? 'strained' : 'low';
        return (
          <div className="viz-vital" role="listitem" key={v.label} title={v.hint}>
            <span className="viz-vital-label">{v.label}</span>
            <span className="viz-vital-value">{pct}<small>%</small></span>
            <span className={`viz-vital-track is-${tone}`}><i style={{ width: `${pct}%` }} /></span>
            <span className="viz-vital-word">{v.neutral ? 'earned' : v.invert ? (tone === 'bad' ? 'heavy' : tone === 'warn' ? 'building' : 'light') : word}</span>
          </div>
        );
      })}
    </div>
  );
}

// ---------- temperament ----------

export interface TraitRow { axis: string; lo: string; hi: string; now: number; base: number }

/**
 * Who they were vs who they are, as two shapes on one radar.
 *
 * Each spoke runs from the low pole (centre) to the high pole (rim), so −1..+1
 * maps to 0..R and the brighter middle ring is "neither". Drift reads as the
 * accent shape pulling away from the gray one — far easier to take in than
 * eight sliders whose marks move by hundredths.
 */
export function TemperamentRadar({ traits }: { traits: TraitRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, avail] = useWidth<HTMLDivElement>(380);
  /** Room for the pole labels on either side, so none is clipped by the card. */
  const gutter = 80;
  const R = Math.round(Math.max(60, Math.min(108, (avail - gutter * 2) / 2)));
  const size = (R + gutter) * 2;
  const c = size / 2;
  const n = traits.length;
  const angle = (i: number) => -Math.PI / 2 + (i / n) * Math.PI * 2;
  const pt = (i: number, v: number) => {
    const r = ((clamp(v) + 1) / 2) * R;
    return [c + Math.cos(angle(i)) * r, c + Math.sin(angle(i)) * r] as const;
  };
  const poly = (key: 'now' | 'base') => traits.map((t, i) => pt(i, t[key]).join(',')).join(' ');
  const h = hover !== null ? traits[hover] : null;

  return (
    <div className="viz-radar" ref={ref}>
      <svg width={size} height={R * 2 + 56} viewBox={`0 ${c - R - 28} ${size} ${R * 2 + 56}`} role="img"
        aria-label="Temperament radar: card baseline and present self on eight axes">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <polygon key={f} className={f === 0.5 ? 'viz-ring viz-ring-mid' : 'viz-ring'}
            points={traits.map((_, i) => [c + Math.cos(angle(i)) * R * f, c + Math.sin(angle(i)) * R * f].join(',')).join(' ')} />
        ))}
        {traits.map((_, i) => (
          <line key={i} className="viz-spoke" x1={c} y1={c} x2={c + Math.cos(angle(i)) * R} y2={c + Math.sin(angle(i)) * R} />
        ))}
        <polygon className="viz-shape-base" points={poly('base')} />
        <polygon className="viz-shape-now" points={poly('now')} />
        {traits.map((t, i) => {
          const [x, y] = pt(i, t.now);
          const [lx, ly] = [c + Math.cos(angle(i)) * (R + 22), c + Math.sin(angle(i)) * (R + 22)];
          const anchor = Math.abs(Math.cos(angle(i))) < 0.2 ? 'middle' : Math.cos(angle(i)) > 0 ? 'start' : 'end';
          return (
            <g key={t.axis} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}>
              <text className={`viz-radar-label${hover === i ? ' is-on' : ''}`} x={lx} y={ly + 4} textAnchor={anchor}>{t.hi}</text>
              <circle className="viz-hit" cx={x} cy={y} r={12} />
              <circle className="viz-dot" cx={x} cy={y} r={4} />
            </g>
          );
        })}
      </svg>
      <div className="viz-radar-legend">
        <span><i className="viz-key-now" /> now</span>
        <span><i className="viz-key-base" /> as the card wrote them</span>
      </div>
      {/* Always there, so reading a spoke does not move the card. */}
      <p className="viz-radar-readout" aria-live="polite">
        {h && (
          <span key={h.axis} className="m-fade">
            <b>{h.lo} ↔ {h.hi}</b> now {signed(h.now, 3)} · card {signed(h.base, 2)}
            {Math.abs(h.now - h.base) > 0.0005 && <> · drift {signed(h.now - h.base, 3)}</>}
          </span>
        )}
      </p>
    </div>
  );
}

/** The radar's table twin: every axis, its value and its drift, largest drift first. */
export function TraitTable({ traits }: { traits: TraitRow[] }) {
  const rows = traits.slice().sort((a, b) => Math.abs(b.now - b.base) - Math.abs(a.now - a.base));
  const maxDrift = Math.max(0.05, ...rows.map((r) => Math.abs(r.now - r.base)));
  return (
    <table className="viz-table viz-traits">
      <thead><tr><th>Axis</th><th className="num">Now</th><th>Drift from card</th></tr></thead>
      <tbody>
        {rows.map((t) => {
          const d = t.now - t.base;
          const w = (Math.abs(d) / maxDrift) * 50;
          return (
            <tr key={t.axis} title={`${t.lo} (−1) … ${t.hi} (+1). Card ${signed(t.base)}, now ${signed(t.now, 3)}`}>
              <td><span className="viz-pole">{t.lo}</span><span className="viz-pole-sep">↔</span><span className="viz-pole">{t.hi}</span></td>
              <td className="num">{signed(t.now, 3)}</td>
              <td>
                <span className="viz-drift">
                  <span className="viz-drift-track">
                    <i style={{ left: d >= 0 ? '50%' : `${50 - w}%`, width: `${w}%`,
                      background: Math.abs(d) < 0.0005 ? 'transparent' : d > 0 ? 'var(--accent)' : '#f0a63a' }} />
                  </span>
                  <span className="viz-drift-num">{Math.abs(d) < 0.0005 ? '—' : `${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(3)}`}</span>
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- people ----------

const AXES: { key: keyof BrainRelation; label: string; closer: boolean }[] = [
  { key: 'trust', label: 'Trust', closer: true },
  { key: 'affection', label: 'Affection', closer: true },
  { key: 'respect', label: 'Respect', closer: true },
  { key: 'fear', label: 'Fear', closer: false },
  { key: 'resentment', label: 'Resentment', closer: false },
];

/**
 * Colour by what a value does to the bond, not by its sign.
 *
 * High fear is a positive number but it pushes people apart, so painting it in
 * the same chartreuse as high trust would read backwards. The printed number
 * keeps the raw sign; the colour carries the meaning.
 */
function cellStyle(v: number, closer: boolean) {
  const effect = closer ? v : -v;
  const a = Math.min(0.62, Math.abs(effect) * 0.62);
  if (Math.abs(v) < 0.04) return { background: 'transparent' };
  const rgb = effect > 0 ? ACCENT : DANGER;
  return { background: `rgba(${rgb}, ${a.toFixed(3)})`, color: effect > 0 && a > 0.38 ? '#000' : undefined };
}

export function PeopleMatrix({ people, bonds }: { people: BrainRelation[]; bonds: BrainGraph['bonds'] }) {
  const rows = useMemo(() => people.slice().sort((a, b) => b.interactions - a.interactions), [people]);
  const maxMoments = Math.max(1, ...rows.map((p) => p.interactions));
  const bondOf = (p: BrainRelation) => bonds.find((b) => b.key === p.key)
    ?? bonds.find((b) => b.displayName.toLowerCase() === p.displayName.toLowerCase());
  if (!rows.length) return <p className="t-caption">They have not formed a view of anyone yet.</p>;
  return (
    <div className="viz-matrix-wrap">
      <table className="viz-table viz-matrix">
        <thead>
          <tr>
            <th className="viz-sticky">Person</th>
            <th>Shared moments</th>
            {AXES.map((a) => <th key={a.key} className="num">{a.label}</th>)}
            <th>Bond</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const bond = bondOf(p);
            return (
              <tr key={p.key}>
                <th className="viz-sticky" scope="row">{p.displayName}</th>
                <td>
                  <span className="viz-moments">
                    <span className="viz-moments-bar"><i style={{ width: `${(p.interactions / maxMoments) * 100}%` }} /></span>
                    <span className="num">{p.interactions}</span>
                  </span>
                </td>
                {AXES.map((a) => {
                  const v = Number(p[a.key]) || 0;
                  return (
                    <td key={a.key} className="num viz-cell" style={cellStyle(v, a.closer)}
                      title={`${p.displayName} · ${a.label.toLowerCase()} ${signed(v)}`}>
                      {signed(v)}
                    </td>
                  );
                })}
                <td className="viz-bond">
                  {bond ? (
                    <span title={bond.description}>
                      {bond.ruptures > 0 ? `${bond.ruptures} rupture${bond.ruptures === 1 ? '' : 's'}` : 'unbroken'}
                      {bond.repairs > 0 && ` · ${bond.repairs} repaired`}
                      {bond.transferredFrom && ` · echoes ${bond.transferredFrom}`}
                    </span>
                  ) : <span className="t-caption">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="viz-matrix-key t-caption">
        <span><i style={{ background: `rgba(${ACCENT}, .55)` }} /> draws them closer</span>
        <span><i style={{ background: `rgba(${DANGER}, .55)` }} /> pushes them apart</span>
        <span>Numbers are the raw −1 … +1 reading; fear and resentment are red when high.</span>
      </p>
    </div>
  );
}

// ---------- goals ----------

export function GoalBars({ goals }: { goals: BrainGraph['workingSelf']['goals'] }) {
  const rows = goals.slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || b.priority - a.priority);
  return (
    <ul className="viz-goals">
      {rows.map((g) => (
        <li key={g.id} data-status={g.status}>
          <span className="viz-goal-text">{g.text}</span>
          <span className="viz-goal-bar" title={`Priority ${Math.round(g.priority * 100)}%`}><i style={{ width: `${clamp(g.priority, 0, 1) * 100}%` }} /></span>
          <span className="viz-goal-meta">{Math.round(g.priority * 100)}% · {g.status}</span>
        </li>
      ))}
    </ul>
  );
}

/** A −1..+1 reading drawn from a centre line, with its number beside it. */
export function PolarityBar({ value, label }: { value: number; label: string }) {
  const v = clamp(value);
  return (
    <span className="viz-polarity" title={`${label} ${signed(v)}`}>
      <span className="viz-polarity-track">
        <i style={{ left: v >= 0 ? '50%' : `${50 + v * 50}%`, width: `${Math.abs(v) * 50}%`,
          background: v >= 0 ? 'var(--accent)' : 'var(--danger)' }} />
      </span>
      <span className="num">{signed(v)}</span>
    </span>
  );
}

// ---------- story ----------

/**
 * The emotional arc: one valence line across every memory, in the order it was
 * laid down, with chapter boundaries as hairlines. Arousal rides as dot size
 * rather than a second axis (one-axis rule). Hover gives the memory; click opens it.
 */
export function EmotionArc({ nodes, chapters, onSelect }: {
  nodes: BrainGraphNode[];
  chapters: BrainGraph['chapters'];
  onSelect: (id: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(() => nodes.slice().sort((a, b) => a.encodedAt - b.encodedAt), [nodes]);
  const height = 172;
  const pad = { l: 34, r: 12, t: 22, b: 22 };
  const w = Math.max(10, width - pad.l - pad.r);
  const h = height - pad.t - pad.b;
  if (series.length < 2) return <div ref={ref} className="viz-arc-empty t-caption">The arc appears once there are a few memories.</div>;
  const x = (i: number) => pad.l + (i / (series.length - 1)) * w;
  const y = (v: number) => pad.t + ((1 - clamp(v)) / 2) * h;
  const line = series.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(n.valence).toFixed(1)}`).join('');
  const bounds = chapters
    .map((c) => ({ c, i: series.findIndex((n) => n.chapterId === c.id) }))
    .filter((b) => b.i > 0)
    .sort((a, b) => a.i - b.i);
  const hv = hover !== null ? series[hover] : null;

  function nearest(clientX: number, rect: DOMRect) {
    const rel = clientX - rect.left - pad.l;
    return Math.max(0, Math.min(series.length - 1, Math.round((rel / w) * (series.length - 1))));
  }

  return (
    <div ref={ref} className="viz-arc">
      <svg width={width} height={height} role="img" tabIndex={0}
        aria-label={`Emotional arc across ${series.length} memories. Arrow keys move, Enter opens.`}
        onFocus={() => setHover((at) => at ?? series.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const at = hover ?? series.length - 1;
          if (e.key === 'ArrowLeft') setHover(Math.max(0, at - 1));
          else if (e.key === 'ArrowRight') setHover(Math.min(series.length - 1, at + 1));
          else if ((e.key === 'Enter' || e.key === ' ') && series[at]) onSelect(series[at].id);
          else return;
          e.preventDefault();
        }}
        onMouseMove={(e) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const at = series[nearest(e.clientX, e.currentTarget.getBoundingClientRect())];
          if (at) onSelect(at.id);
        }}>
        {[1, 0.5, 0, -0.5, -1].map((v) => (
          <g key={v}>
            <line className={v === 0 ? 'viz-axis' : 'viz-grid'} x1={pad.l} x2={pad.l + w} y1={y(v)} y2={y(v)} />
            {(v === 1 || v === 0 || v === -1) && (
              <text className="viz-tick" x={pad.l - 6} y={y(v) + 4} textAnchor="end">{v === 1 ? 'good' : v === 0 ? '0' : 'pain'}</text>
            )}
          </g>
        ))}
        {bounds.map(({ c, i }, k) => {
          const title = c.title.length > 22 ? `${c.title.slice(0, 21)}…` : c.title;
          const room = (k === bounds.length - 1 ? width : x(bounds[k + 1].i)) - x(i);
          return (
          <g key={c.id}>
            <line className="viz-grid" x1={x(i)} x2={x(i)} y1={pad.t - 6} y2={pad.t + h} />
            {/* Label only when there is room, so neighbouring titles never collide. */}
            {room > title.length * 5.8 + 12 && (
              <text className="viz-tick" x={x(i) + 4} y={pad.t - 9}>{title}</text>
            )}
          </g>
          );
        })}
        <path className="viz-arc-line" d={line} />
        {series.map((n, i) => (
          <circle key={n.id} className="viz-arc-dot" cx={x(i)} cy={y(n.valence)}
            r={series.length > 160 ? 2.5 : 3 + n.arousal * 2.5}
            style={{ fill: n.valence >= 0 ? 'var(--accent)' : 'var(--danger)', opacity: n.status === 'dormant' ? 0.3 : n.status === 'faded' ? 0.6 : 1 }} />
        ))}
        {hv && hover !== null && (
          <g pointerEvents="none">
            <line className="viz-crosshair" x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + h} />
            <circle className="viz-dot" cx={x(hover)} cy={y(hv.valence)} r={5} />
          </g>
        )}
      </svg>
      <Presence>{hv && hover !== null && (
        <div className="viz-tip m-fade" style={{ left: Math.min(Math.max(8, x(hover) - 130), width - 268) }}>
          <b>{hv.emotion}</b> · {signed(hv.valence)} valence · {hv.arousal.toFixed(2)} arousal
          <span>{hv.gist}</span>
          <em>{new Date(hv.encodedAt).toLocaleString()} · click to open</em>
        </div>
      )}</Presence>
    </div>
  );
}

/** Magnitude by kind: one hue, ranked, value at the tip. */
export function KindBars({ nodes, labels }: { nodes: BrainGraphNode[]; labels: Record<string, string> }) {
  const counts = Object.entries(labels)
    .map(([kind, label]) => ({ kind, label, n: nodes.filter((x) => x.kind === kind).length,
      live: nodes.filter((x) => x.kind === kind && x.status !== 'dormant').length }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...counts.map((c) => c.n));
  return (
    <ul className="viz-kinds">
      {counts.map((c) => (
        <li key={c.kind} title={`${c.n} ${c.label.toLowerCase()} · ${c.n - c.live} slipped away`}>
          <span className="viz-kind-label">{c.label}</span>
          <span className="viz-kind-bar">
            <i className="is-all" style={{ width: `${(c.n / max) * 100}%` }} />
            <i className="is-live" style={{ width: `${(c.live / max) * 100}%` }} />
          </span>
          <span className="num">{c.n}</span>
        </li>
      ))}
      <li className="viz-kinds-key t-caption"><span><i className="is-live" /> still reachable</span><span><i className="is-all" /> slipped away</span></li>
    </ul>
  );
}
