/** Messages: the thread list, one conversation, and starting a new one. Gram DMs reuse the conversation view. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronLeft, PenSquare, Send, Check } from 'lucide-react';
import type { PhoneThread } from '@shared/phone';
import { api, type PhonePhoto } from '../../api';
import { photoLine } from '@shared/phone';
import { clockTime, shortAgo, useDraft, usePhone } from './context';
import { SoftReveal } from '../SoftReveal';
import { Presence } from '../motion/Presence';
import { smoothHeight } from '../motion/smoothHeight';
import { PhoneImage } from './PhoneImage';
import { PhoneFace } from './PhoneFace';
import { PhoneCamera } from './PhoneCamera';

function lastLine(t: PhoneThread, me: string): string {
  const m = t.messages[t.messages.length - 1];
  if (!m) return 'No messages yet';
  const body = m.text ?? (m.imageText ? 'Photo' : '');
  return m.from === 'me' ? `You: ${body}` : body;
}

export function MessagesList() {
  const { phone, face, open } = usePhone();
  const threads = phone.threads.filter((t) => t.app === 'messages' && t.messages.length)
    .sort((a, b) => (b.messages.at(-1)?.at ?? 0) - (a.messages.at(-1)?.at ?? 0));
  return (
    <div className="ph-app ph-messages">
      <header className="ph-bar ph-bar-large">
        <button className="ph-back" aria-label="Home" onClick={() => open({ app: 'home' })}><ChevronLeft size={20} /></button>
        <h1>Messages</h1>
        <button className="ph-icon" onClick={() => open({ app: 'compose' })} aria-label="New message"><PenSquare size={19} /></button>
      </header>
      <div className="ph-scroll">
        {!threads.length && (
          <div className="ph-empty">
            <p>No conversations yet.</p>
            <button className="ph-primary" onClick={() => open({ app: 'compose' })}>Text someone</button>
          </div>
        )}
        {threads.map((t) => {
          const f = t.members.length === 1 ? face(t.members[0]) : { name: t.members.map((m) => face(m).name.split(' ')[0]).join(', '), hue: 210 };
          const unread = t.messages.length > t.readUpTo;
          const typing = phone.typing[t.id];
          return (
            <button key={t.id} className={`ph-row${unread ? ' is-unread' : ''}`} onClick={() => open({ app: 'thread', threadId: t.id })}>
              {unread && <i className="ph-dot" />}
              <PhoneFace face={f} size={46} />
              <span className="ph-row-main">
                <span className="ph-row-top"><b>{f.name}</b><em>{shortAgo(t.messages.at(-1)!.at, phone.now)}</em></span>
                <span className="ph-row-sub">{typing ? 'typing…' : lastLine(t, phone.owner.name)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ComposeMessage({ to: initialTo = [] }: { to?: string[] }) {
  const { phone, face, open, run, busy } = usePhone();
  const [to, setTo] = useState<string[]>(initialTo);
  const [text, setText] = useDraft(`${phone.chatId}:compose:${[...initialTo].sort().join('|')}`, '');
  const sending = useRef(false);
  async function send() {
    if (!to.length || !text.trim() || busy || sending.current) return;
    sending.current = true;
    let threadId: string | undefined;
    const ok = await run('Sending', async () => {
      const fresh = await api.phone.text(phone.chatId, { to, text: text.trim() });
      const key = to.slice().sort().join('|');
      threadId = fresh.threads.find((x) => x.app === 'messages' && x.members.slice().sort().join('|') === key)?.id;
      return fresh;
    });
    sending.current = false;
    if (ok) {
      setText('');
      open(threadId ? { app: 'thread', threadId } : { app: 'messages' });
    }
  }
  return (
    <div className="ph-app ph-messages">
      <header className="ph-bar">
        <button className="ph-back" onClick={() => open({ app: 'messages' })}><ChevronLeft size={20} /> Messages</button>
        <b>New message</b>
        <span />
      </header>
      <div className="ph-scroll">
        <p className="ph-section">To</p>
        {phone.contacts.map((c) => {
          const on = to.includes(c.id);
          return (
            <button key={c.id} className={`ph-row ph-pick${on ? ' is-on' : ''}`} onClick={() => setTo(on ? to.filter((x) => x !== c.id) : [...to, c.id])}>
              <PhoneFace face={face(c.id)} size={36} />
              <span className="ph-row-main"><b>{c.name}</b>{c.note && <span className="ph-row-sub">{c.note}</span>}</span>
              <span className="ph-check">{on && <Check size={14} className="m-pop" />}</span>
            </button>
          );
        })}
      </div>
      <Composer value={text} onChange={setText} onSend={() => void send()} placeholder={to.length > 1 ? 'Group message' : 'Text message'} disabled={!to.length || !!busy} />
    </div>
  );
}

function Composer({ value, onChange, onSend, onPhoto, placeholder, disabled }: {
  value: string; onChange: (v: string) => void; onSend: () => void; onPhoto?: () => void; placeholder: string; disabled?: boolean;
}) {
  return (
    <form className="ph-composer" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      {onPhoto && <button type="button" className="ph-icon" onClick={onPhoto} disabled={disabled} aria-label="Photo"><Camera size={20} /></button>}
      <input className="ph-input ph-pill" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} disabled={disabled} />
      <button type="submit" className="ph-send" disabled={disabled || !value.trim()} aria-label="Send"><Send size={16} /></button>
    </form>
  );
}

/**
 * One conversation — a text thread or a Gram DM. Bubbles group by sender and
 * time; "Read" and "typing…" come from the server's view of now.
 */
export function ThreadView({ threadId, personaId }: { threadId?: string; personaId?: string }) {
  const { phone, face, open, back, run, busy, minimized } = usePhone();
  const thread = threadId ? phone.threads.find((t) => t.id === threadId)
    : phone.threads.find((t) => t.app === 'gram' && t.members.length === 1 && t.members[0] === personaId);
  const isGram = thread ? thread.app === 'gram' : !!personaId;
  const members = thread?.members ?? (personaId ? [personaId] : []);
  const draftKey = `${phone.chatId}:${isGram ? `dm:${members[0]}` : threadId}`;
  const [text, setText] = useDraft(draftKey, '');
  const [camera, setCamera] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [failedPhoto, setFailedPhoto] = useDraft<{ photo: PhonePhoto; preview?: string } | null>(`${draftKey}:photo`, null);
  const sending = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const count = thread?.messages.length ?? 0;

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [count, pending, phone.typing[thread?.id ?? '']]);
  useEffect(() => {
    if (!minimized && thread && thread.messages.length > thread.readUpTo) void run('', () => api.phone.read(phone.chatId, { threadId: thread.id }));
  }, [phone.chatId, thread?.id, count, run, minimized]);
  // A bar opening below the messages must not hide the last one.
  const atEnd = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(() => { if (atEnd.current) el.scrollTop = el.scrollHeight; });
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);

  async function send(photo?: PhonePhoto, preview?: string) {
    if (busy || sending.current) return;
    photo ??= failedPhoto?.photo;
    preview ??= failedPhoto?.preview;
    const body = text.trim();
    if (!body && !photo) return;
    sending.current = true;
    setPending(photo ? `📷 ${photoLine(preview ?? 'Photo', 120)}` : body);
    const ok = await run(photo ? 'Sending photo' : 'Sending', () => isGram
      ? api.phone.dm(phone.chatId, { personaId: members[0], text: body || undefined, photo })
      : api.phone.text(phone.chatId, { threadId: thread?.id, to: thread ? undefined : members, text: body || undefined, photo }));
    if (ok) { setText(''); setFailedPhoto(null); }
    else if (photo) setFailedPhoto({ photo, preview });
    sending.current = false;
    setPending(null);
  }

  const title = members.length === 1 ? face(members[0]) : { name: members.map((m) => face(m).name.split(' ')[0]).join(', '), hue: 210 };
  const msgs = thread?.messages ?? [];
  const lastMine = [...msgs].reverse().find((m) => m.from === 'me');
  const typing = thread ? phone.typing[thread.id] : undefined;
  const groups = useMemo(() => {
    const out: { from: string; items: typeof msgs; at: number; gap: boolean }[] = [];
    msgs.forEach((m, i) => {
      const prev = msgs[i - 1];
      const gap = !prev || m.at - prev.at > 20 * 60_000;
      if (!out.length || out[out.length - 1].from !== m.from || gap) out.push({ from: m.from, items: [m], at: m.at, gap });
      else out[out.length - 1].items.push(m);
    });
    return out;
  }, [msgs]);

  return (
    <div className={`ph-app ${isGram ? 'ph-gram ph-dm' : 'ph-messages'}`}>
      <header className="ph-bar ph-thread-bar">
        <button className="ph-back" aria-label="Back" onClick={back}><ChevronLeft size={20} /></button>
        <button className="ph-thread-who" onClick={() => isGram && members.length === 1 && open({ app: 'gram-user', personaId: members[0] })}>
          <PhoneFace face={title} size={isGram ? 30 : 38} />
          <span><b>{isGram && 'handle' in title && title.handle ? title.handle : title.name}</b>{isGram && <em>{title.name}</em>}</span>
        </button>
        <span />
      </header>
      <div className="ph-scroll ph-bubbles" ref={scroller} onLoadCapture={(e) => { if (atEnd.current) e.currentTarget.scrollTop = e.currentTarget.scrollHeight; }} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {groups.map((g, gi) => (
          <div key={gi} className={`ph-bubble-group${g.from === 'me' ? ' is-me' : ''}`}>
            {g.gap && <p className="ph-stamp">{new Date(g.at).toLocaleDateString([], { weekday: 'short' })} {clockTime(g.at)}</p>}
            {g.from !== 'me' && members.length > 1 && <p className="ph-sender">{face(g.from).name}</p>}
            {g.items.map((m) => (
              <div key={m.id} className="ph-bubble-row">
                {g.from !== 'me' && isGram && <PhoneFace face={face(g.from)} size={24} />}
                <div className={`ph-bubble${m.imageId || m.imageText ? ' is-photo' : ''}`} title={clockTime(m.at)}>
                  {m.imageId && <PhoneImage imageId={m.imageId} text={m.imageText ?? ''} />}
                  {!m.imageId && m.imageText && (
                    <button type="button" ref={smoothHeight} className="ph-words-open" aria-expanded={opened === m.id} aria-label={`${opened === m.id ? 'Close' : 'Open'} photo: ${m.imageText}`}
                      onClick={() => setOpened(opened === m.id ? null : m.id)}>
                      <PhoneImage text={m.imageText} size={opened === m.id ? 'full' : 'card'} />
                    </button>
                  )}
                  {m.text && <span>{m.text}</span>}
                </div>
              </div>
            ))}
          </div>
        ))}
        {pending && (
          <div className="ph-bubble-group is-me m-rise">
            <div className="ph-bubble-row"><div className="ph-bubble is-pending">{pending}</div></div>
            <p className="ph-receipt" role="status">{busy || 'Sending'}…</p>
          </div>
        )}
        {lastMine && !pending && !typing && thread && msgs[msgs.length - 1]?.from === 'me' && (
          <p className="ph-receipt m-fade">{(thread.leftOnRead ?? []).length ? `Read${members.length > 1 ? ` by ${(thread.leftOnRead ?? []).map((m) => face(m).name.split(' ')[0]).join(', ')}` : ''}` : 'Delivered'}</p>
        )}
        {typing && (
          <div className="ph-bubble-group m-fade"><div className="ph-bubble-row">
            {isGram && <PhoneFace face={face(typing[0])} size={24} />}
            <div className="ph-bubble ph-typing" role="status" aria-label={`${face(typing[0]).name} is typing`}><i /><i /><i /></div>
          </div></div>
        )}
      </div>
      <SoftReveal show={!!failedPhoto}><div className="ph-photo-retry"><span>Photo not sent.</span><button className="ph-text-btn" disabled={!!busy} onClick={() => void send()}>Retry</button><button className="ph-text-btn" disabled={!!busy} onClick={() => setFailedPhoto(null)}>Remove</button></div></SoftReveal>
      <Composer value={text} onChange={setText} onSend={() => void send()} onPhoto={() => setCamera(true)} placeholder={isGram ? 'Message…' : 'Text message'} disabled={!!busy || !!pending} />
      <Presence>{camera && <PhoneCamera onClose={() => setCamera(false)} onPick={(photo, preview) => { setCamera(false); void send(photo, preview); }} />}</Presence>
    </div>
  );
}
