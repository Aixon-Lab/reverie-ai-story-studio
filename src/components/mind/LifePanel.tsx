/** The life behind a character, how it taught them to act, and what this story has changed. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MindView } from '../../../shared/mind/compose';
import { api } from '../../api';
import { SoftReveal } from '../SoftReveal';
import { AiGlyph } from '../motion/AiGlyph';
import './mind.css';

const OFTEN = { 1: 'Once', 2: 'More than once', 3: 'For years' } as const;
const NEEDS = [['safety', 'Safety'], ['belonging', 'Closeness'], ['worth', 'Respect'], ['control', 'Control']] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LifePanel({ chatId, characterId, name }: { chatId: string; characterId: string; name: string }) {
  const [view, setView] = useState<MindView | null>(null);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const turn = useRef(0);
  /** Counts failures so polling carries on after one. */
  const [failures, setFailures] = useState(0);

  const load = useCallback(async (job: () => Promise<MindView>) => {
    const mine = ++turn.current;
    // The old error stays until something succeeds, so a failing poll does not blink.
    try {
      const next = await job();
      if (turn.current !== mine) return;
      setError('');
      setView(next);
    } catch (err: any) {
      if (turn.current !== mine) return;
      setError(err?.message ?? 'Could not read this mind.');
      setFailures((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    setView(null);
    setError('');
    setWriting(false);
    void load(() => api.mind.get(chatId, characterId));
    return () => { turn.current++; };
  }, [chatId, characterId, load]);

  useEffect(() => {
    if (!view?.forming) return;
    const t = window.setTimeout(() => void load(() => api.mind.get(chatId, characterId)), 4000);
    return () => window.clearTimeout(t);
  }, [view, failures, chatId, characterId, load]);

  async function write() {
    setError('');
    setWriting(true);
    await load(() => api.mind.form(chatId, characterId));
    setWriting(false);
  }

  if (!view) {
    return (
      <div className="life m-fade">
        {error ? (
          <div className="page-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setError(''); void load(() => api.mind.get(chatId, characterId)); }}>
              Retry
            </button>
          </div>
        ) : <p className="t-caption" role="status">Reading…</p>}
      </div>
    );
  }
  const busy = writing || view.forming;

  return (
    <div className="life m-fade">
      <SoftReveal show={!!error}><p className="life-error" role="alert">{error}</p></SoftReveal>
      {view.moment && (
        <section className="panel life-moment" aria-label="Right now">
          <h2 className="t-label">Right now</h2>
          <p><b>{cap(view.moment.feeling)}</b>, from {view.moment.what}.</p>
          <p className="t-caption">
            {view.moment.heldBack ? `The first impulse is to ${view.moment.impulse}. Instead, ${name} ${view.moment.act}.` : `${name} ${view.moment.act}.`}
            {view.moment.past ? ` It reaches back to this: ${view.moment.past}` : ''}
          </p>
        </section>
      )}

      {view.formed && view.onMind.length > 0 && (
        <section className="panel" aria-label="On their mind">
          <h2 className="t-label">On their mind</h2>
          <ul className="life-learned">{view.onMind.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
      )}

      <div className={`life-cols${view.formed || view.learned.length ? '' : ' is-single'}`}>
        <section className="panel" aria-label="The life before this story">
          <div className="life-head">
            <h2 className="t-label">Before this story</h2>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void write()}>
              <span className="m-stack">
                <span data-off={busy ? '' : undefined}><AiGlyph size={14} /> {view.formed ? 'Write again' : 'Write their life'}</span>
                <span data-off={busy ? undefined : ''}>{busy && <AiGlyph busy size={14} />} Writing…</span>
              </span>
            </button>
          </div>
          {view.formed ? (
            <ol className="life-line">
              {view.life.map((e) => (
                <li key={e.id}>
                  <span className="life-age num">{Math.round(e.age)}</span>
                  <div><p>{e.gist}</p><span className="t-caption">{OFTEN[e.often]} · {e.source === 'card' ? 'from the card' : 'filled in'}</span></div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="t-caption">
              {busy ? `Working out what made ${name} who they are.` : `${name} has no past yet. It is written from the card after their first reply, or you can write it now.`}
            </p>
          )}
        </section>

        <div className="life-stack">
          {view.formed && (
            <section className="panel" aria-label="How they react">
              <h2 className="t-label">What it taught them</h2>
              <dl className="life-ways">
                {view.ways.map((w) => (
                  <div key={w.when}>
                    <dt>When {w.when}</dt>
                    <dd>{cap(w.now)}.{w.changed && <span className="t-caption"> Changed by this story. It used to be: {w.before}.</span>}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {view.formed && (
            <section className="panel" aria-label="What they need">
              <h2 className="t-label">What they need</h2>
              <ul className="life-needs">
                {NEEDS.map(([id, label]) => (
                  <li key={id}>
                    <span>{label}</span>
                    <span className="life-fill" role="img" aria-label={`${label}: ${Math.round(view.needs[id] * 100)}% met`}><i style={{ width: `${view.needs[id] * 100}%` }} /></span>
                    <span className="t-caption">{view.needs[id] < 0.45 ? 'Running low' : view.needs[id] > 0.8 ? 'Full' : 'Steady'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {view.formed && (
            <section className="panel" aria-label="What they believe">
              <h2 className="t-label">What they believe</h2>
              <ul className="life-beliefs">
                {view.beliefs.map((b) => (
                  <li key={b.id}>
                    <span className={b.now < 0.45 ? 'is-on' : ''}>{b.low}</span>
                    <span className="life-scale" role="img" aria-label={`${Math.round(b.now * 100)}% toward “${b.high}”, ${Math.round(b.before * 100)}% before the story`}>
                      <i className="was" style={{ left: `${b.before * 100}%` }} /><i className="now" style={{ left: `${b.now * 100}%` }} />
                    </span>
                    <span className={b.now > 0.55 ? 'is-on' : ''}>{b.high}</span>
                  </li>
                ))}
              </ul>
              <p className="t-caption">The hollow mark is where they stood before this story.</p>
            </section>
          )}
          {view.learned.length > 0 && (
            <section className="panel" aria-label="Learned here">
              <h2 className="t-label">Learned in this story</h2>
              <ul className="life-learned">{view.learned.map((l) => <li key={l.what}>To brace for {l.what}. <span className="t-caption">From {l.from}</span></li>)}</ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
