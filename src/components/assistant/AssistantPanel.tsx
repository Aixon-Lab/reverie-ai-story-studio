/** The assistant's window: thread list, conversation, tagged edits and the question box. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check, ChevronLeft, Copy, Eraser, Eye, History, Maximize2, Minimize2, Pencil, RotateCcw, Search, Send, Square,
  SquarePen, Tag as TagIcon, Trash2, Undo2,
} from 'lucide-react';
import { TAG_THREAD, wordDiff, type AssistantEdit, type AssistantStep, type AssistantTurn, type AssistantView } from '@shared/assistant';
import { useTags } from '../../lib/tags';
import { IconAi, IconClose } from '../Icons';
import { SoftReveal } from '../SoftReveal';
import { AiGlyph } from '../motion/AiGlyph';
import { smoothHeight } from '../motion/smoothHeight';
import { AnswerText } from './AnswerText';
import { readScreen } from './screen';
import type { useAssistant } from './useAssistant';

type Assistant = ReturnType<typeof useAssistant>;

const IN_CHAT = ['What is going on right now?', 'What does everyone want here?', 'Has this come up in another chat?'];
const ELSEWHERE = ['What can you look into?', 'Which chats have I used lately?', 'Who am I playing as?'];

/** Asks once more in place, then does it. Forgets the first press after a moment. */
function Sure({ children, label, sure, onSure, className = 'icon-btn' }: { children: ReactNode; label: string; sure: string; onSure: () => void; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={armed ? 'ra-sure' : className} aria-label={armed ? sure : label} title={armed ? undefined : label}
      onBlur={() => setArmed(false)} onClick={(e) => { e.stopPropagation(); if (armed) { setArmed(false); onSure(); } else setArmed(true); }}>
      {armed ? sure : children}
    </button>
  );
}

function when(at: number): string {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function ThreadList({ a, onPicked, className = '', problem }: { a: Assistant; onPicked: () => void; className?: string; problem?: string | null }) {
  const [find, setFind] = useState('');
  const [naming, setNaming] = useState<{ id: string; title: string } | null>(null);
  const list = a.threads.filter((t) => t.title.toLowerCase().includes(find.trim().toLowerCase()));
  const pick = (id: string | null) => { void a.go(id); onPicked(); };
  return (
    <nav className={`ra-list${className}`} aria-label="Threads">
      <SoftReveal show={!!problem}><p className="ra-error" role="alert">{problem}</p></SoftReveal>
      <button type="button" className="ra-new" onClick={() => pick(null)}><SquarePen size={15} /> New thread</button>
      <button type="button" className={`ra-row ra-row-tags${a.current === TAG_THREAD ? ' is-on' : ''}`} onClick={() => pick(TAG_THREAD)}>
        <TagIcon size={14} /><span className="ra-row-title">Tagged edits</span>
      </button>
      {a.threads.length > 6 && (
        <label className="ra-find"><Search size={13} /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a thread" aria-label="Find a thread" /></label>
      )}
      <div className="ra-rows">
        {!list.length && a.listState === 'ready' && <p className="ra-none">{find ? 'No thread has that name.' : 'Your threads will be kept here.'}</p>}
        {!list.length && a.listState === 'loading' && <p className="ra-none m-fade" role="status">Loading threads…</p>}
        {!list.length && a.listState === 'failed' && (
          <div className="ra-none m-fade" role="alert">Your threads could not be loaded. <button type="button" className="ra-link" onClick={() => void a.refresh()}><RotateCcw size={13} /> Try again</button></div>
        )}
        {list.map((t) => (naming?.id === t.id ? (
          <input key={t.id} className="ra-rename" autoFocus value={naming.title} aria-label="Thread name" maxLength={80}
            onChange={(e) => setNaming({ id: t.id, title: e.target.value })}
            onBlur={() => { void a.rename(t.id, naming.title); setNaming(null); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') { e.nativeEvent.stopPropagation(); setNaming(null); }
            }} />
        ) : (
          <div key={t.id} data-thread={t.id} className={`ra-row${a.current === t.id ? ' is-on' : ''}`}>
            <button type="button" className="ra-row-open" onClick={() => pick(t.id)} title={t.title}>
              <span className="ra-row-title">{t.title}</span><span className="ra-row-when">{when(t.updatedAt)}</span>
            </button>
            <span className="ra-row-tools">
              <button type="button" className="icon-btn" aria-label={`Rename ${t.title}`} title="Rename" onClick={() => setNaming({ id: t.id, title: t.title })}><Pencil size={13} /></button>
              <Sure label={`Delete ${t.title}`} sure="Delete?" onSure={() => void a.remove(t.id)}><Trash2 size={13} /></Sure>
            </span>
          </div>
        )))}
      </div>
      {a.threads.length > 1 && !find && (
        <Sure className="ra-all" label="Delete all threads" sure={`Delete all ${a.threads.length} threads?`} onSure={() => void a.removeAll()}><Trash2 size={13} /> Delete all threads</Sure>
      )}
    </nav>
  );
}

function Steps({ steps, onGo }: { steps: AssistantStep[]; onGo: (to: string) => void }) {
  return (
    <ul className="ra-steps" aria-label="Looked in">
      {steps.map((s, i) => <li key={i}>{s.to ? <button type="button" onClick={() => onGo(s.to!)}>{s.label}</button> : s.label}</li>)}
    </ul>
  );
}

/** What changed, with only a few words around each change. */
function Edit({ turnId, edit, a }: { turnId: string; edit: AssistantEdit; a: Assistant }) {
  const here = useTags((s) => s.bridge?.chatId === edit.chatId);
  const [busy, setBusy] = useState<'' | 'applied' | 'undone'>('');
  const parts = useMemo(() => wordDiff(edit.before, edit.after).map((p, i, all) => {
    if (p.kind !== 'same') return p;
    const flat = p.text.replace(/\s*\n\s*/g, ' ');
    if (flat.length < 90) return { ...p, text: flat };
    const head = i ? flat.slice(0, 36).replace(/\S*$/, '') : ''; const tail = i < all.length - 1 ? flat.slice(-36).replace(/^\S*/, '') : '';
    return { ...p, text: `${head}…${tail}` };
  }), [edit.before, edit.after]);
  const draft = a.drafts.find((d) => d.turnId === turnId && d.messageId === edit.messageId);
  const state = draft?.state ?? edit.state;
  const act = async (state: 'applied' | 'undone') => { setBusy(state); await a.place(turnId, edit, state); setBusy(''); };
  return (
    <div className={`ra-edit is-${state}`}>
      <p className="ra-diff">{parts.map((p, i) => (p.kind === 'same' ? <span key={i}>{p.text}</span> : p.kind === 'cut' ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>))}</p>
      <div className="ra-edit-foot">
        <span key={`${state}:${!!draft}`} className="m-fade">{draft ? (state === 'applied' ? 'In the editor. Press Save to keep it.' : 'Taken out of the editor') : state === 'applied' ? <><Check size={13} /> Changed in {edit.name}’s message</> : state === 'undone' ? 'Undone' : 'Not in the message yet'}</span>
        <button type="button" className="ra-link ra-act" disabled={!!busy || !here} aria-busy={!!busy} title={here ? undefined : 'Open that chat first'}
          onClick={() => void act(state === 'applied' ? 'undone' : 'applied')}>
          {busy ? <><AiGlyph busy size={13} /> {busy === 'undone' ? 'Undoing…' : 'Applying…'}</>
            : state === 'applied' ? <><Undo2 size={13} /> Undo</> : state === 'undone' ? <><RotateCcw size={13} /> Put it back</> : 'Apply'}
        </button>
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState<'' | 'copied' | 'failed'>('');
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(''), done === 'copied' ? 1500 : 4000);
    return () => clearTimeout(t);
  }, [done]);
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setDone('copied');
    } catch { setDone('failed'); }
  };
  return (
    <button type="button" className="ra-link ra-copy" onClick={() => void copy()} aria-live="polite">
      {done === 'copied' ? <><Check size={13} /> Copied</> : done === 'failed' ? <><Copy size={13} /> Copy failed</> : <><Copy size={13} /> Copy</>}
    </button>
  );
}

function Turn({ t, before, last, a, view, onGo }: { t: AssistantTurn; before?: AssistantTurn; last: boolean; a: Assistant; view: AssistantView; onGo: (to: string) => void }) {
  if (t.role === 'user') {
    return (
      <div className="ra-turn ra-user">
        {t.where && t.where !== before?.where && <span className="ra-where">{t.where}</span>}
        {t.tags?.map((x) => <span key={x.messageId} className="ra-quote"><TagIcon size={11} /> <b>{x.name}</b> {x.text.replace(/[*_]/g, '').slice(0, 90)}</span>)}
        <div className="ra-bubble">{t.text}</div>
      </div>
    );
  }
  return (
    <div className="ra-turn ra-reply">
      {!!t.steps?.length && <Steps steps={t.steps} onGo={onGo} />}
      <AnswerText text={t.text} />
      {t.edits?.map((e) => <Edit key={e.messageId} turnId={t.id} edit={e} a={a} />)}
      {!t.edits && a.current !== TAG_THREAD && (
        <div className="ra-tools">
          {t.stopped && <span>Stopped early</span>}
          <CopyButton text={t.text} />
          {last && before?.role === 'user' && !a.busy && <button type="button" className="ra-link" onClick={() => a.ask(before.text, { ...view, screen: readScreen() }, true)}><RotateCcw size={13} /> Try again</button>}
        </div>
      )}
    </div>
  );
}

export function AssistantPanel({ a, view, wide, big, onBig, onClose, onHeadDown }: {
  a: Assistant; view: AssistantView;
  /** Room for the thread list beside the conversation. */
  wide: boolean;
  big: boolean; onBig: () => void; onClose: () => void;
  onHeadDown?: (e: React.PointerEvent<HTMLElement>) => void;
}) {
  const navigate = useNavigate();
  const [listing, setListing] = useState(false);
  const { input, setInput } = a;
  /** Set once the narrow window has swapped views, so opening it does not slide. */
  const [swapped, setSwapped] = useState(false);
  const showThreads = (on: boolean) => { setSwapped(true); setListing(on); };
  const { tags, bridge, untag } = useTags();
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const tagging = a.current === TAG_THREAD;
  const showList = wide || listing;
  const title = tagging ? 'Tagged edits' : a.threads.find((t) => t.id === a.current)?.title ?? 'New thread';
  const inChat = view.path.startsWith('/chat/');

  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [a.turns, a.live?.text, a.live?.steps.length, a.error, listing]);
  useEffect(() => { const t = setTimeout(() => box.current?.focus({ preventScroll: true }), 160); return () => clearTimeout(t); }, [a.current, tags.length]);
  useEffect(() => { if (tagging) setListing(false); }, [tagging, tags.length]);

  /** The last question was stopped, or failed, before any words came. */
  const unanswered = !tagging && !a.busy && a.turns.at(-1)?.role === 'user';
  const canSend = !!input.trim() && !a.busy && !a.opening && (!tagging || !!tags.length);
  const send = (text = input) => {
    if (!text.trim() || a.busy || a.opening || (tagging && !tags.length)) return;
    // A suggestion chip leaves whatever is half typed alone.
    const typed = text === input;
    if (!tagging) { if (a.ask(text, { ...view, screen: readScreen() }) && typed) setInput(''); return; }
    if (typed) setInput('');
    // Failed: give the instruction back, unless something new has been typed since.
    void a.change(text, view.label).then((ok) => { if (!ok) setInput((now) => now || text); });
  };

  return (
    <>
      <header className="ra-head" onPointerDown={onHeadDown}>
        {listing && !wide
          ? <button type="button" className="icon-btn" aria-label="Back to the thread" onClick={() => showThreads(false)}><ChevronLeft size={17} /></button>
          : <span className="reverie-desk-mark"><IconAi size={16} /></span>}
        <span className="ra-titles">
          <b>Reverie Assistant</b>
          <span title={title}>{listing && !wide ? 'All threads' : title}</span>
        </span>
        {!wide && !listing && <button type="button" className="icon-btn" aria-label="All threads" title="All threads" onClick={() => showThreads(true)}><History size={16} /></button>}
        {!wide && <button type="button" className="icon-btn" aria-label="New thread" title="New thread" onClick={() => { void a.go(null); showThreads(false); }}><SquarePen size={16} /></button>}
        {!!a.turns.length && !(listing && !wide) && <Sure label="Clear this thread" sure="Clear?" onSure={() => void a.clear(a.current)}><Eraser size={16} /></Sure>}
        <button type="button" className="icon-btn" aria-label={big ? 'Make smaller' : 'Expand'} title={big ? 'Make smaller' : 'Expand'} onClick={onBig}>{big ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}><IconClose size={16} /></button>
      </header>
      <div className="ra-body">
        {showList && <ThreadList a={a} onPicked={() => showThreads(false)} problem={!wide ? a.error : null} className={wide ? ' m-fade' : swapped ? ' ra-in-list' : ''} />}
        {(wide || !listing) && (
          <section className={`ra-main${!wide && swapped ? ' ra-in-main' : ''}`}>
            <div className="ra-log" ref={log} aria-live="polite">
              {a.opening && !a.turns.length && !a.error && <div className="ra-opening m-fade" role="status" aria-label="Opening the thread"><i /><i /><i /></div>}
              {!a.opening && !a.turns.length && !a.live && !a.error && (tagging ? (
                <div className="ra-empty m-fade">
                  <p>{tags.length ? 'Say what to change. Everything else in the message stays as it is.' : 'Press Tag on a message in a chat, then say what to change in it.'}</p>
                  {!!tags.length && <p className="ra-example">I like everything, but make it $200,000.</p>}
                </div>
              ) : (
                <div className="ra-empty m-fade">
                  <p>Ask about what is open, or anything else in your library: other chats, characters, memories, lore, novels and settings.</p>
                  <div className="reverie-desk-chips">
                    {(inChat ? IN_CHAT : ELSEWHERE).map((s) => <button key={s} type="button" className="reverie-chip" onClick={() => send(s)}>{s}</button>)}
                  </div>
                </div>
              ))}
              {a.turns.map((t, i) => <Turn key={t.id} t={t} before={t.role === 'user' ? a.turns.slice(0, i).findLast((x) => x.role === 'user') : a.turns[i - 1]} last={i === a.turns.length - 1} a={a} view={view} onGo={(to) => navigate(to)} />)}
              {a.live && (
                <div className="ra-turn ra-reply m-rise">
                  {!!a.live.steps.length && <Steps steps={a.live.steps} onGo={(to) => navigate(to)} />}
                  {a.live.text ? <AnswerText text={a.live.text} /> : <p className="ra-wait"><AiGlyph busy size={14} /><span key={a.live.steps.length ? 'found' : 'start'} className="m-fade">{a.live.tagging ? 'Changing it…' : a.live.steps.length ? 'Reading what it found…' : 'Thinking…'}</span></p>}
                </div>
              )}
              {(a.error || unanswered) && (
                <div className={`m-rise ${a.error ? 'ra-error' : 'ra-tools'}`} role={a.error ? 'alert' : undefined}>
                  <span>{a.error ?? 'Stopped before an answer'}</span>
                  {unanswered && <button type="button" className="ra-link" onClick={() => a.ask(a.turns.at(-1)!.text, { ...view, screen: readScreen() }, true)}><RotateCcw size={13} /> Try again</button>}
                  {/* A tagged edit that failed: the words are back in the box. */}
                  {tagging && a.error && !!input.trim() && !!tags.length && !a.busy && <button type="button" className="ra-link" onClick={() => send()}><RotateCcw size={13} /> Try again</button>}
                  {!tagging && a.error && !!a.current && !a.turns.length && <button type="button" className="ra-link" onClick={() => void a.go(a.current)}><RotateCcw size={13} /> Try again</button>}
                </div>
              )}
            </div>
            <form className="ra-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <div ref={smoothHeight} className="ra-context">
              {tagging ? !!tags.length && (
                <div className="ra-tags">
                  {tags.map((t) => (
                    <span key={t.messageId} className="ra-tag m-fade"><TagIcon size={12} /><b>{t.name}</b>
                      <span>{(bridge?.read(t.messageId) ?? '').replace(/[*_]/g, '').replace(/\s+/g, ' ').slice(0, 70)}</span>
                      <button type="button" aria-label={`Remove the tag on ${t.name}’s message`} onClick={() => untag(t.messageId)}><IconClose size={12} /></button>
                    </span>
                  ))}
                </div>
              ) : (
                <span className="ra-sees m-fade" title="The assistant can see this page as you ask"><Eye size={12} /> {[view.label, view.drawer && `${view.drawer} panel`, view.phone && 'phone'].filter(Boolean).join(' · ')}</span>
              )}
              </div>
              <div className="ra-ask">
                <textarea ref={box} className="reverie-desk-input" rows={1} value={input} aria-label={tagging ? 'What to change' : 'Ask Reverie Assistant'}
                  placeholder={tagging ? (tags.length ? 'What should change?' : 'Tag a message first') : 'Ask anything…'}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                {a.busy
                  ? <button type="button" className="reverie-send is-stop" onClick={a.stop} aria-label="Stop"><Square size={12} fill="currentColor" /></button>
                  : <button type="submit" className="reverie-send" disabled={!canSend} aria-label="Send"><Send size={14} /></button>}
              </div>
            </form>
          </section>
        )}
      </div>
    </>
  );
}
