/** The World rail: where and when the story is, what the player has decreed, and who they have met.
 *  Shows only what the player's character knows until the curtain is opened. */
import { collapse } from '../../lib/motion';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, Eye, EyeOff, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { PLAYER_ID, type Destiny, type WorldTempo, type WorldView, type WorldViewPerson } from '@shared/world/types';
import { api } from '../../api';
import { useApp } from '../../store';
import { Avatar } from '../Avatar';
import { useConfirm } from '../ConfirmDialog';
import { SoftReveal } from '../SoftReveal';
import { AiGlyph } from '../motion/AiGlyph';
import { smoothHeight } from '../motion/smoothHeight';
import './world.css';

const POLL_MS = 3000;
const FIRST = 8;
/** The server keeps the latest eight and drops the oldest without asking. */
const MAX_DESTINIES = 8;
const MAX_DESTINY_TEXT = 400;

/** A destiny being written survives the rail closing or changing tab. */
const drafts = new Map<string, DestinyFields>();

/** Promotions under way. They outlive the panel, so closing the rail cannot lead to paying for the same one twice. */
const promotions = new Map<string, Promise<void>>();

type Option<T extends string> = { id: T; label: string; hint: string };

const STRENGTHS: Option<Destiny['strength']>[] = [
  { id: 'drift', label: 'Drift', hint: 'A light lean' },
  { id: 'pull', label: 'Pull', hint: 'Keeps making chances' },
  { id: 'bound', label: 'Bound', hint: 'Never gives up' },
];
const PACES: Option<Destiny['pace']>[] = [
  { id: 'slow', label: 'Slow', hint: 'Over a long story' },
  { id: 'steady', label: 'Steady', hint: 'A step now and then' },
  { id: 'soon', label: 'Soon', hint: 'As soon as it fits' },
];
const TEMPOS: Option<WorldTempo>[] = [
  { id: 'calm', label: 'Calm', hint: 'Mostly quiet, few surprises' },
  { id: 'alive', label: 'Alive', hint: 'Things happen now and then' },
  { id: 'stormy', label: 'Stormy', hint: 'Something is often going on' },
];
const THREAD_STATUS = { open: 'Under way', landed: 'Came to a head', closed: 'Over' } as const;

const labelOf = <T extends string>(options: Option<T>[], id: T) => options.find((o) => o.id === id)?.label ?? id;
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const messageOf = (err: unknown) => (err instanceof Error && err.message) || 'Something went wrong. Try again.';

export interface WorldPanelProps {
  chatId: string;
  /** Bumped by the chat after each message so the panel refetches. */
  version: number;
  /** A turn is in progress; disable actions that would start another. */
  busy: boolean;
  /** By characterId. */
  avatars: Record<string, string | undefined>;
  /** Give a walk-on a full part: the parent calls the API, adds the card to the chat and refreshes. */
  onPromote: (personId: string) => Promise<void>;
  /** Called with every view fetched. With the curtain open these carry spoilers (`view.curtain`). */
  onView?: (view: WorldView) => void;
}

/** Keyed by chat, so drafts, the curtain and requests in flight never carry over to another story. */
export function WorldPanel(props: WorldPanelProps) {
  return <ChatWorld key={props.chatId} {...props} />;
}

function ChatWorld({ chatId, version, busy, avatars, onPromote, onView }: WorldPanelProps) {
  const confirm = useConfirm();
  const [view, setView] = useState<WorldView | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [curtain, setCurtain] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  /** Counts finished fetches, so a failed poll still schedules the next one. */
  const [settled, setSettled] = useState(0);

  const alive = useRef(true);
  /** Only the newest request may write the view. */
  const latest = useRef(0);
  const curtainRef = useRef(false);
  const onViewRef = useRef(onView);
  useEffect(() => { onViewRef.current = onView; });
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const accept = useCallback((next: WorldView) => {
    setView(next);
    setLoadError('');
    setSettled((n) => n + 1);
    onViewRef.current?.(next);
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    const current = () => alive.current && mine === latest.current;
    try {
      const next = await api.world.get(chatId, curtainRef.current);
      if (current()) accept(next);
    } catch (err) {
      if (!current()) return;
      setLoadError(messageOf(err));
      setSettled((n) => n + 1);
    }
  }, [chatId, accept]);

  useEffect(() => { void refresh(); }, [refresh, version]);

  /** Kept apart from `act`: it runs for a minute or more and must not hold up other requests. */
  const followPromotion = useCallback(async (personId: string, job: Promise<void>) => {
    const key = `promote:${personId}`;
    setPending((p) => new Set(p).add(key));
    let failed = '';
    try { await job; } catch (err) { failed = messageOf(err); }
    if (!alive.current) return;
    setPending((p) => { const left = new Set(p); left.delete(key); return left; });
    if (failed) setActionError(failed);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    for (const [key, job] of promotions) {
      if (key.startsWith(`${chatId}:`)) void followPromotion(key.slice(chatId.length + 1), job);
    }
  }, [chatId, followPromotion]);

  function promote(personId: string) {
    const key = `${chatId}:${personId}`;
    if (promotions.has(key)) return;
    setActionError('');
    const job = onPromote(personId).finally(() => { promotions.delete(key); });
    promotions.set(key, job);
    void followPromotion(personId, job);
  }

  const working = !!view?.working;
  useEffect(() => {
    if (!working) return;
    const t = window.setTimeout(() => void refresh(), POLL_MS);
    return () => window.clearTimeout(t);
  }, [working, settled, refresh]);

  /** Runs one change. Resolves true if it worked. */
  async function act(key: string, change: () => Promise<WorldView | void>): Promise<boolean> {
    const mine = ++latest.current;
    setActionError('');
    setPending((p) => new Set(p).add(key));
    let ok = true;
    let next: WorldView | void = undefined;
    try {
      next = await change();
    } catch (err) {
      ok = false;
      if (alive.current) setActionError(messageOf(err));
    }
    if (!alive.current) return ok;
    setPending((p) => { const left = new Set(p); left.delete(key); return left; });
    // Changes answer with the curtain down, and an older answer may miss a newer change.
    if (next && mine === latest.current && !curtainRef.current) accept(next);
    else void refresh();
    return ok;
  }

  function showCurtain(open: boolean) {
    curtainRef.current = open;
    setCurtain(open);
    void refresh();
  }

  if (!view) {
    return (
      <div className="wld" key="loading">
        {loadError
          ? <Problem text={loadError} action="Retry" onAction={() => { setLoadError(''); void refresh(); }} />
          : <div className="wld-skeleton m-fade" role="status" aria-label="Loading the world"><i /><i /><i /><i /></div>}
      </div>
    );
  }

  const problems = (
    <>
      {/* The reveal itself is the sticky box; inside a wrapper it would not stick. */}
      <SoftReveal show={!!(actionError || loadError)} className="wld-alerts">
        <div className="wld-alerts-list">
          {actionError && <Problem text={actionError} action="Dismiss" onAction={() => setActionError('')} />}
          {loadError && <Problem text={loadError} action="Retry" onAction={() => void refresh()} />}
        </div>
      </SoftReveal>
      <SoftReveal show={!!view.error}><Problem text={`The world could not move on last time. ${view.error}`} /></SoftReveal>
    </>
  );

  if (!view.exists) {
    const waking = view.working || pending.has('start');
    return (
      <div className="wld m-fade" key="empty">
        <div className="wld-empty" ref={smoothHeight}>
          <h3 className="t-heading">A living world</h3>
          <p>People here get lives of their own. Things happen while you are elsewhere, and they can find their way back to you.</p>
          {waking ? (
            <div role="status" className="wld-waking m-fade">
              <span className="wld-bar" aria-hidden />
              <span className="t-caption">Waking this world. This takes 10 to 60 seconds.</span>
            </div>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy}
              onClick={() => void act('start', () => api.world.start(chatId))}>
              <AiGlyph size={15} />
              Wake this world
            </button>
          )}
          <p className="t-caption">It makes extra model calls as your story goes on.</p>
        </div>
        {problems}
      </div>
    );
  }

  // Closing the curtain hides everything at once, before the server has answered.
  const reveal = curtain && view.curtain;
  const people = view.people.filter((p) => p.id !== PLAYER_ID && (reveal || p.met || p.here));
  const events = view.events.filter((e) => reveal || !e.hidden);
  const here = people.filter((p) => p.here);
  const full = view.destinies.length >= MAX_DESTINIES;

  /** The row closes as soon as the server agrees, and comes back if it does not. */
  async function removeRow(key: string, change: () => Promise<WorldView>) {
    let stay = () => {};
    const done = await act(key, async () => {
      const next = await change();
      stay = await collapse(document.querySelector(`[data-row="${CSS.escape(key)}"]`));
      return next;
    });
    if (!done) stay();
  }

  async function removeDestiny(d: Destiny) {
    if (!await confirm({ title: 'Remove this destiny?', body: d.text, confirmLabel: 'Remove', danger: true }) || !alive.current) return;
    await removeRow(`destiny:${d.id}`, () => api.world.removeDestiny(chatId, d.id));
  }

  async function removePerson(p: WorldViewPerson) {
    if (!await confirm({
      title: `Remove ${p.name}?`, body: 'They leave this world. What is already written stays in the chat.', confirmLabel: 'Remove', danger: true,
    }) || !alive.current) return;
    await removeRow(`person:${p.id}`, () => api.world.removePerson(chatId, p.id));
  }

  async function reset() {
    if (!await confirm({
      title: 'Start this world over?',
      body: 'This deletes its people, events and destinies. Your chat is not touched. You can wake a new world afterwards.',
      confirmLabel: 'Start over', danger: true,
    }) || !alive.current) return;
    await act('reset', async () => {
      const empty = await api.world.reset(chatId);
      if (alive.current) { curtainRef.current = false; setCurtain(false); }
      return empty;
    });
  }

  function change(body: { enabled?: boolean; tempo?: WorldTempo }) {
    setView((v) => v && { ...v, ...body });
    void act('settings', () => api.world.patch(chatId, body));
  }

  return (
    <div className="wld m-fade" key="world">
      {problems}

      <Section title="Now" aside={view.working && <span className="wld-working m-fade" role="status">The world is moving</span>}>
        <p className="wld-when">{[view.when, view.time].filter(Boolean).join(' · ')}</p>
        {view.place && <p className="wld-text">{view.place}</p>}
        <p className="t-caption">{here.length ? `Here with you: ${here.map((p) => p.name).join(', ')}` : 'Nobody else is here.'}</p>
        <SoftReveal show={!view.enabled}><p className="t-caption">This world is off. Nothing moves until you turn it on in Settings.</p></SoftReveal>
      </Section>

      <Section title="Destinies">
        <p className="t-caption">Characters never see these, and they may refuse.</p>
        {full
          ? <p className="t-caption m-fade">You have {MAX_DESTINIES} destinies. Remove one to add another.</p>
          : <DestinyForm submitLabel="Add destiny" draftKey={chatId} saving={pending.has('add')}
              onSubmit={(fields) => act('add', () => api.world.addDestiny(chatId, fields))} />}
        {view.destinies.length > 0 && (
          <ul className="wld-list">
            {[...view.destinies].reverse().map((d) => (
              <DestinyRow key={d.id} destiny={d} saving={pending.has(`destiny:${d.id}`)}
                onPatch={(fields) => act(`destiny:${d.id}`, () => api.world.patchDestiny(chatId, d.id, fields))}
                onRemove={() => void removeDestiny(d)} />
            ))}
          </ul>
        )}
      </Section>

      <Section title="People">
        <MoreList items={people} empty="You have not met anyone yet." render={(p) => (
          <PersonRow key={p.id} person={p} avatar={p.characterId ? avatars[p.characterId] : undefined} reveal={reveal}
            promoting={pending.has(`promote:${p.id}`)}
            locked={pending.has(`person:${p.id}`)}
            cannotPromote={busy || !view.enabled || [...pending].some((k) => k.startsWith('promote:'))}
            onPromote={() => promote(p.id)}
            onRemove={() => void removePerson(p)} />
        )} />
      </Section>

      <Section title="What has happened">
        <MoreList items={events} empty="Nothing yet." render={(e) => (
          <li key={e.id} className="wld-row wld-event">
            <span className="t-caption">
              {e.when}
              {e.hidden && <span className="wld-hidden"><EyeOff size={12} aria-hidden /> You don’t know this</span>}
            </span>
            <span className="wld-text">{e.what}</span>
            {reveal && e.because && <span className="t-caption">Because: {e.because}</span>}
          </li>
        )} />
      </Section>

      <Section title="Behind the curtain">
        {/* The height glides; secrets leave the page the moment the curtain closes. */}
        <div className="wld-curtain" ref={smoothHeight}>
        {!curtain && view.openThreads > 0 && (
          <p className="wld-text">
            {view.openThreads === 1 ? '1 thing is moving that you don’t know about.' : `${view.openThreads} things are moving that you don’t know about.`}
          </p>
        )}
        <p className="t-caption">
          {curtain ? 'Secrets and hidden events are showing on this page.' : 'Spoilers: shows secrets, hidden events and what people really want.'}
        </p>
        <button type="button" className="btn btn-secondary btn-sm wld-start" aria-pressed={curtain} onClick={() => showCurtain(!curtain)}>
          {curtain ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
          {curtain ? 'Close the curtain' : 'Look behind the curtain'}
        </button>
        {curtain && !reveal && !loadError && <p className="t-caption m-fade" role="status">Loading…</p>}
        {reveal && (view.threads.length === 0 ? <p className="t-caption m-fade">Nothing is under way.</p> : (
          <ul className="wld-list m-fade">
            {view.threads.map((t) => (
              <li key={t.id} className="wld-row">
                <span className="wld-name">{t.title}</span>
                <span className="wld-clock-line">
                  <ThreadClock filled={t.filled} size={t.size} />
                  <span className="t-caption">{THREAD_STATUS[t.status]}</span>
                </span>
                {t.truth && <span className="t-caption">The truth: {t.truth}</span>}
              </li>
            ))}
          </ul>
        ))}
        </div>
      </Section>

      <Section title="Settings">
        <label className="skill-switch wld-start">
          <input type="checkbox" role="switch" checked={view.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
          <span className="skill-switch-track" aria-hidden><span className="skill-switch-thumb" /></span>
          <span className="t-label">Keep this world moving</span>
        </label>
        <Options label="Tempo" options={TEMPOS} value={view.tempo} onChange={(tempo) => change({ tempo })} />
        <button type="button" className="btn btn-ghost btn-danger btn-sm wld-start wld-flush"
          disabled={busy || view.working || pending.has('reset')} onClick={() => void reset()}>
          Start this world over
        </button>
        <NewStories />
      </Section>
    </div>
  );
}

/** Applies to every new conversation, not this one. */
function NewStories() {
  const { settings, saveSettings } = useApp();
  const [error, setError] = useState('');
  return (
    <>
      <label className="skill-switch wld-start">
        <input type="checkbox" role="switch" checked={settings?.worldAutoStart !== false}
          onChange={(e) => { setError(''); saveSettings({ worldAutoStart: e.target.checked }).catch((err) => setError(messageOf(err))); }} />
        <span className="skill-switch-track" aria-hidden><span className="skill-switch-thumb" /></span>
        <span className="t-label">Start a world in new conversations</span>
      </label>
      <SoftReveal show={!!error}><Problem text={error} /></SoftReveal>
    </>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="wld-section" aria-labelledby={id}>
      <div className="wld-section-head"><h3 id={id} className="t-section">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

function Problem({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="wld-problem" role="alert">
      <span>{text}</span>
      {action && <button type="button" className="chip" onClick={onAction}>{action}</button>}
    </div>
  );
}

function Options<T extends string>({ label, options, value, onChange }: {
  label: string; options: Option<T>[]; value: T; onChange: (id: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="wld-options">
      <legend className="field-label">{label}</legend>
      <div className="wld-options-row">
        {options.map((o) => (
          <label key={o.id} className="wld-option">
            <input type="radio" name={name} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} />
            <span className="wld-option-face">
              <span className="t-label">{o.label}</span>
              <span className="wld-option-hint">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The first few, then the rest on request. */
function MoreList<T>({ items, empty, render }: { items: T[]; empty: string; render: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="t-caption">{empty}</p>;
  return (
    <>
      <ul className="wld-list" ref={smoothHeight}>{(all ? items : items.slice(0, FIRST)).map(render)}</ul>
      {items.length > FIRST && (
        <button type="button" className="chip wld-start" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show ${items.length - FIRST} more`}
        </button>
      )}
    </>
  );
}

type DestinyFields = Pick<Destiny, 'text' | 'strength' | 'pace'>;

function DestinyForm({ initial, draftKey, submitLabel, saving, onSubmit, onCancel }: {
  initial?: DestinyFields;
  /** Keeps what is being written under this key until it is saved. */
  draftKey?: string;
  submitLabel: string;
  saving: boolean;
  onSubmit: (fields: DestinyFields) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [kept] = useState(() => (draftKey ? drafts.get(draftKey) : undefined));
  const [text, setText] = useState(initial?.text ?? kept?.text ?? '');
  const [strength, setStrength] = useState<Destiny['strength']>(initial?.strength ?? kept?.strength ?? 'pull');
  const [pace, setPace] = useState<Destiny['pace']>(initial?.pace ?? kept?.pace ?? 'steady');
  useEffect(() => {
    if (!draftKey) return;
    if (text) drafts.set(draftKey, { text, strength, pace }); else drafts.delete(draftKey);
  }, [draftKey, text, strength, pace]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const sent = text.trim();
    if (!sent || saving) return;
    // Keep the words if it failed, or if more were typed meanwhile.
    if (await onSubmit({ text: sent, strength, pace }) && !initial) {
      // Also when the panel has closed meanwhile, so a saved destiny is not offered again.
      if (draftKey && drafts.get(draftKey)?.text.trim() === sent) drafts.delete(draftKey);
      setText((now) => (now.trim() === sent ? '' : now));
    }
  }

  return (
    <form className="wld-form" onSubmit={(e) => void submit(e)}>
      <textarea className="textarea wld-textarea" rows={2} maxLength={MAX_DESTINY_TEXT} value={text} autoFocus={!!initial}
        aria-label="What should come to pass" placeholder="Maya and I fall in love, slowly" onChange={(e) => setText(e.target.value)} />
      <Options label="Strength" options={STRENGTHS} value={strength} onChange={setStrength} />
      <Options label="Pace" options={PACES} value={pace} onChange={setPace} />
      <div className="wld-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!text.trim() || saving}>
          {!initial && <Plus size={15} aria-hidden />}{saving ? 'Saving…' : submitLabel}
        </button>
        {onCancel && <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function DestinyRow({ destiny: d, saving, onPatch, onRemove }: {
  destiny: WorldView['destinies'][number];
  saving: boolean;
  onPatch: (fields: Partial<DestinyFields & { status: 'active' | 'paused' }>) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    editButton.current?.focus();
  }, [editing]);
  const stopEditing = () => { returnFocus.current = true; setEditing(false); };

  const [showRefused, setShowRefused] = useState(false);
  const done = d.status === 'fulfilled';
  const paused = d.status === 'paused';

  if (editing && !done) {
    return (
      <li className="wld-row" ref={smoothHeight}>
        <DestinyForm initial={d} submitLabel="Save" saving={saving} onCancel={stopEditing}
          onSubmit={async (fields) => { const ok = await onPatch(fields); if (ok) stopEditing(); return ok; }} />
      </li>
    );
  }
  return (
    <li className={`wld-row${done || paused ? ' is-dim' : ''}`} data-row={`destiny:${d.id}`} ref={smoothHeight}>
      <div className="wld-row-top">
        <span className="wld-text">{d.text}</span>
        <span className="wld-icons">
          {!done && (
            <>
              <button type="button" className="icon-btn" disabled={saving} aria-label={paused ? 'Resume destiny' : 'Pause destiny'}
                title={paused ? 'Resume' : 'Pause'} onClick={() => void onPatch({ status: paused ? 'active' : 'paused' })}>
                {paused ? <Play size={15} /> : <Pause size={15} />}
              </button>
              <button type="button" ref={editButton} className="icon-btn" disabled={saving} aria-label="Edit destiny" title="Edit"
                onClick={() => setEditing(true)}>
                <Pencil size={15} />
              </button>
            </>
          )}
          <button type="button" className="icon-btn icon-btn-danger" disabled={saving} aria-label="Remove destiny" title="Remove" onClick={onRemove}>
            <Trash2 size={15} />
          </button>
        </span>
      </div>
      <span className="t-caption">
        {(done ? ['Done', sentence(d.stageLabel)] : [
          paused && 'Paused', sentence(d.stageLabel), labelOf(STRENGTHS, d.strength), labelOf(PACES, d.pace),
        ]).filter(Boolean).join(' · ')}
      </span>
      {d.resisted.length > 0 && (
        <div className="wld-refused">
          <button type="button" className="t-caption" aria-expanded={showRefused} onClick={() => setShowRefused(!showRefused)}>
            <ChevronRight size={12} aria-hidden /> Refused {d.resisted.length === 1 ? 'once' : `${d.resisted.length} times`}
          </button>
          <SoftReveal show={showRefused}><ul>{d.resisted.map((r, i) => <li key={i} className="t-caption">{r}</li>)}</ul></SoftReveal>
        </div>
      )}
    </li>
  );
}

function PersonRow({ person: p, avatar, reveal, promoting, locked, cannotPromote, onPromote, onRemove }: {
  person: WorldViewPerson;
  avatar?: string;
  reveal: boolean;
  promoting: boolean;
  locked: boolean;
  cannotPromote: boolean;
  onPromote: () => void;
  onRemove: () => void;
}) {
  const met = !p.met ? 'Not met' : p.appearances > 1 ? `Met ${p.appearances} times` : p.appearances === 1 ? 'Met once' : '';
  return (
    <li className="wld-row wld-person" data-row={`person:${p.id}`}>
      <Avatar key={avatar} src={avatar} name={p.name} characterId={p.characterId} size={36} interactive={false} />
      <div className="wld-person-body">
        <span className="wld-name">{p.name}</span>
        <span className="t-caption">
          {p.here && <span className="wld-here">Here now</span>}{p.here && (p.role || met) ? ' · ' : ''}
          {[p.role && sentence(p.role), met].filter(Boolean).join(' · ')}
        </span>
        {reveal && (p.want || p.doing || p.where || p.secret) && (
          <dl className="wld-facts m-fade">
            {p.want && <><dt>Wants</dt><dd>{p.want}</dd></>}
            {p.doing && <><dt>Doing</dt><dd>{p.doing}</dd></>}
            {p.where && <><dt>Where</dt><dd>{p.where}</dd></>}
            {p.secret && <><dt>Secret</dt><dd>{p.secret}</dd></>}
          </dl>
        )}
        {!p.characterId && (promoting
          ? <span className="t-caption wld-writing m-fade" role="status"><AiGlyph busy size={14} />Writing their part. This can take a minute or two.</span>
          : (
            <div className="wld-actions">
              <button type="button" className="chip" disabled={cannotPromote || locked} aria-label={`Give ${p.name} a full part`} onClick={onPromote}>
                <AiGlyph size={13} /> Give them a full part
              </button>
              <button type="button" className="chip" disabled={locked} aria-label={`Remove ${p.name} from this world`} onClick={onRemove}>
                Remove from this world
              </button>
            </div>
          ))}
      </div>
    </li>
  );
}

function ThreadClock({ filled, size }: { filled: number; size: number }) {
  return (
    <span className="wld-clock" role="img" aria-label={`${filled} of ${size}`}>
      {Array.from({ length: Math.max(0, size) }, (_, i) => <span key={i} data-on={i < filled || undefined} />)}
    </span>
  );
}
