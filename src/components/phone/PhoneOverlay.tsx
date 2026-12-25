/**
 * The in-story phone, as a draggable device floating over the chat.
 *
 * It belongs to whoever the human is in this conversation, and everyone in the
 * scene is in its contacts. What happens on it happens in the story: the cast
 * learn about the posts and texts they could see, on their next turn.
 *
 * The shell owns the frame (drag, minimise, status bar), the polling loop that
 * brings in replies as they "arrive", the notification banner, and the small
 * apps (home, contacts, photos, settings). Messages and Gram live alongside.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  BatteryFull, Camera, ChevronLeft, Image as ImageIcon, Minus, MessageCircle, Settings as SettingsIcon, Signal, Users, Wifi, X,
} from 'lucide-react';
import { DEFAULT_PHONE_SETTINGS, type PhoneView } from '@shared/phone';
import { api } from '../../api';
import { useApp } from '../../store';
import { GlobeLoader } from '../GlobeLoader';
import { PhoneImage } from './PhoneImage';
import { Ctx, clockTime, usePhone, type Face, type PhoneCtx, type PhoneRoute } from './context';
import { PhoneFace } from './PhoneFace';
import { ComposeMessage, MessagesList, ThreadView } from './PhoneMessages';
import { EditProfile, GramApp, GramDms, PeopleList, PostDetail, UserProfile } from './PhoneGram';
import './phone.css';

const POS_KEY = 'reverie.phone.pos';

function loadPos(): { x: number; y: number } | null {
  try { const v = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null'); return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null; } catch { return null; }
}

export function PhoneOverlay({ chatId, chatTitle, avatars, onClose }: {
  chatId: string;
  chatTitle: string;
  /** characterId → portrait url, so the cast look like themselves on the phone. */
  avatars: Record<string, string | undefined>;
  onClose: () => void;
}) {
  const [phone, setPhone] = useState<PhoneView | null | undefined>(undefined);
  const [routes, setRoutes] = useState<PhoneRoute[]>([{ app: 'home' }]);
  const [busy, setBusy] = useState('');
  const [toastText, setToastText] = useState('');
  const [banner, setBanner] = useState<PhoneView['notifications'][number] | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const revision = useRef(0);
  const actionPending = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const seen = useRef<Set<string>>(new Set());
  const route = routes[routes.length - 1];
  const hasTyping = !!phone && Object.keys(phone.typing).length > 0;

  const toast = useCallback((t: string) => {
    clearTimeout(toastTimer.current);
    setToastText(t);
    toastTimer.current = setTimeout(() => setToastText(''), 4200);
  }, []);
  useEffect(() => () => { clearTimeout(toastTimer.current); clearTimeout(bannerTimer.current); }, []);

  const absorb = useCallback((next: PhoneView | null) => {
    setPhone(next);
    setLoadError('');
    if (!next) {
      setRoutes([{ app: 'home' }]);
      setBanner(null);
      seen.current.clear();
      return;
    }
    const fresh = next.notifications.filter((n) => !n.read && !seen.current.has(n.id));
    // The first load is history, not news.
    if (seen.current.size || !fresh.length) {
      const newest = fresh[fresh.length - 1];
      if (newest) {
        clearTimeout(bannerTimer.current);
        setBanner(newest);
        bannerTimer.current = setTimeout(() => setBanner((b) => (b?.id === newest.id ? null : b)), 4500);
      }
    }
    for (const n of next.notifications) seen.current.add(n.id);
    if (!seen.current.size) seen.current.add('__loaded__');
  }, []);

  // Replies are stamped in the future; polling is how they "arrive". Faster
  // while someone is typing, slow while minimised.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const started = revision.current;
      if (!actionPending.current) {
        try {
          const next = await api.phone.get(chatId);
          if (alive && started === revision.current) absorb(next);
        } catch (err: any) {
          if (alive && started === revision.current) setLoadError(err?.message ?? 'Could not open the phone.');
        }
      }
      if (!alive) return;
      timer = setTimeout(tick, minimized ? 15_000 : hasTyping ? 1500 : 4000);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [chatId, minimized, absorb, retry, hasTyping]);

  const run = useCallback<PhoneCtx['run']>(async (label, fn) => {
    if (actionPending.current) return false;
    const started = ++revision.current;
    actionPending.current = true;
    if (label) setBusy(label);
    try {
      const next = await fn();
      if (started === revision.current) {
        if (label) { clearTimeout(toastTimer.current); setToastText(''); }
        absorb(next);
      }
      return true;
    } catch (err: any) {
      toast(err?.message ?? 'That did not work.');
      return false;
    } finally {
      actionPending.current = false;
      if (label) setBusy('');
    }
  }, [absorb, toast]);

  const face = useCallback((who: string): Face => {
    if (!phone) return { name: '?', hue: 0 };
    if (who === 'me') return { name: phone.owner.name, src: avatars[phone.owner.characterId ?? '__persona__'], hue: 330, handle: phone.gram.account.handle };
    const contact = phone.contacts.find((c) => c.id === who);
    if (contact) {
      const persona = contact.characterId ? phone.gram.personas.find((p) => p.characterId === contact.characterId) : undefined;
      return { name: contact.name, src: contact.characterId ? avatars[contact.characterId] : undefined, hue: persona?.hue ?? 200, handle: persona?.handle };
    }
    const p = phone.gram.personas.find((x) => x.id === who);
    if (p) return { name: p.displayName, src: p.characterId ? avatars[p.characterId] : undefined, hue: p.hue, handle: p.handle };
    return { name: 'Unknown', hue: 0 };
  }, [phone, avatars]);

  const ctx: PhoneCtx | null = phone ? {
    chatId, phone, run, busy, face, toast,
    open: (r) => setRoutes((rs) => (r.app === 'home' ? [{ app: 'home' }] : [...rs, r])),
    back: () => setRoutes((rs) => (rs.length > 1 ? rs.slice(0, -1) : rs)),
  } : null;

  // ---- dragging ----
  const frame = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => loadPos());
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const clampPos = useCallback((p: { x: number; y: number }) => {
    const el = frame.current;
    const w = el?.offsetWidth ?? 360;
    const h = el?.offsetHeight ?? 740;
    // Never over the chat's own buttons; the handle hangs off the left edge.
    const top = (document.querySelector('.chat-header')?.getBoundingClientRect().bottom ?? 104) + 8;
    return { x: Math.max(46, Math.min(window.innerWidth - w - 12, p.x)), y: Math.max(top, Math.min(window.innerHeight - h - 12, p.y)) };
  }, []);
  useLayoutEffect(() => {
    const el = frame.current;
    setPos((p) => clampPos(p ?? { x: window.innerWidth - (el?.offsetWidth ?? 360) - 28, y: (window.innerHeight - (el?.offsetHeight ?? 740)) / 2 }));
  }, [clampPos, minimized]);
  useEffect(() => {
    const onResize = () => setPos((p) => (p ? clampPos(p) : p));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampPos]);
  function startDrag(e: RPointerEvent) {
    if ((e.target as HTMLElement).closest('button, input, textarea, a')) return;
    const r = frame.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function moveDrag(e: RPointerEvent) {
    if (!drag.current) return;
    setPos(clampPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }));
  }
  function endDrag() {
    if (!drag.current) return;
    drag.current = null;
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch { /* position is a convenience */ }
  }

  const unreadTotal = phone ? phone.unread.messages + phone.unread.gram + phone.unread.notifications : 0;

  if (minimized) {
    return (
      <button className="ph-mini" onClick={() => setMinimized(false)} aria-label="Open the phone">
        <MessageCircle size={18} /> Phone {unreadTotal > 0 && <i>{unreadTotal}</i>}
      </button>
    );
  }

  return (
    <div
      ref={frame}
      className="ph-frame"
      style={pos ? { left: pos.x, top: pos.y } : { visibility: 'hidden' }}
      role="dialog"
      aria-label={`${phone?.owner.name ?? 'Your'} phone`}
    >
      <div className="ph-handle" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <span className="ph-handle-grip" />
        <button className="ph-frame-btn" onClick={() => setMinimized(true)} aria-label="Minimise phone" title="Minimise"><Minus size={14} /></button>
        <button className="ph-frame-btn" onClick={onClose} aria-label="Put the phone away" title="Put the phone away"><X size={14} /></button>
      </div>
      <div className="ph-screen">
        <div className="ph-status" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <b>{clockTime(phone?.now ?? Date.now())}</b>
          <span className="ph-island" />
          <span className="ph-status-icons"><Signal size={13} /><Wifi size={13} /><BatteryFull size={16} /></span>
        </div>
        {banner && ctx && (
          <button className="ph-banner" onClick={() => {
            setBanner(null);
            if (banner.threadId) {
              const t = phone!.threads.find((x) => x.id === banner.threadId);
              ctx.open(t?.app === 'gram' ? { app: 'gram-dm', personaId: t.members[0] } : { app: 'thread', threadId: banner.threadId });
            } else if (banner.postId) ctx.open({ app: 'gram-post', postId: banner.postId });
          }}>
            <span className={`ph-banner-app is-${banner.app}`}>{banner.app === 'gram' ? 'G' : <MessageCircle size={13} />}</span>
            <span className="ph-banner-body"><b>{banner.title}</b><span>{banner.body}</span></span>
            <em>now</em>
          </button>
        )}
        <div className="ph-body">
          {phone === undefined && <div className="ph-empty">{loadError ? <><p className="ph-error" role="alert">{loadError}</p><button className="ph-primary" onClick={() => setRetry((n) => n + 1)}>Try again</button></> : <GlobeLoader size={22} />}</div>}
          {phone === null && <Setup chatId={chatId} chatTitle={chatTitle} onReady={(next) => { ++revision.current; absorb(next); }} />}
          {ctx && (
            <Ctx.Provider value={ctx}>
              <Route key={JSON.stringify(route)} route={route} />
            </Ctx.Provider>
          )}
        </div>
        {ctx && route.app !== 'home' && (
          <button className="ph-home-bar" onClick={() => ctx.open({ app: 'home' })} aria-label="Home"><span /></button>
        )}
        {toastText && <div className="ph-toast" role="alert">{toastText}</div>}
      </div>
    </div>
  );
}

function Route({ route }: { route: PhoneRoute }) {
  switch (route.app) {
    case 'home': return <HomeScreen />;
    case 'messages': return <MessagesList />;
    case 'compose': return <ComposeMessage to={route.to} />;
    case 'thread': return <ThreadView threadId={route.threadId} />;
    case 'contacts': return <Contacts />;
    case 'photos': return <Photos />;
    case 'settings': return <PhoneSettingsApp />;
    case 'gram': return <GramApp tab={route.tab} imageId={route.imageId} kind={route.kind} />;
    case 'gram-post': return <PostDetail postId={route.postId} />;
    case 'gram-user': return <UserProfile personaId={route.personaId} />;
    case 'gram-dms': return <GramDms />;
    case 'gram-dm': return <ThreadView personaId={route.personaId} />;
    case 'gram-people': return <PeopleList list={route.list} />;
    case 'gram-edit': return <EditProfile />;
  }
}

function Setup({ chatId, chatTitle, onReady }: { chatId: string; chatTitle: string; onReady: (p: PhoneView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go() {
    setBusy(true); setError('');
    try { onReady(await api.phone.init(chatId)); } catch (err: any) { setError(err?.message ?? 'Could not set the phone up.'); } finally { setBusy(false); }
  }
  return (
    <div className="ph-setup">
      <div className="ph-setup-logo"><MessageCircle size={30} /></div>
      <h2>Hello</h2>
      <p>This phone belongs to your character in <b>{chatTitle}</b>. Everyone in the scene is in your contacts, and you get a Gram account that fits who you are in the story — public or private, with followers to match.</p>
      <p className="ph-fine">What you do here happens in the story: the cast see what they could plausibly see, and may text you first.</p>
      <button className="ph-primary" disabled={busy} onClick={() => void go()}>{busy ? <><GlobeLoader size={14} /> Reading the story…</> : 'Set up phone'}</button>
      {error && <p className="ph-error">{error}</p>}
    </div>
  );
}

function HomeScreen() {
  const { phone, open } = usePhone();
  const time = new Date(phone.now);
  const apps = [
    { id: 'messages' as const, label: 'Messages', icon: <MessageCircle size={28} />, badge: phone.unread.messages, cls: 'is-messages' },
    { id: 'gram' as const, label: 'Gram', icon: <span className="ph-gram-glyph">G</span>, badge: phone.unread.gram + phone.unread.notifications, cls: 'is-gram' },
    { id: 'contacts' as const, label: 'Contacts', icon: <Users size={26} />, badge: 0, cls: 'is-contacts' },
    { id: 'photos' as const, label: 'Photos', icon: <ImageIcon size={26} />, badge: 0, cls: 'is-photos' },
    { id: 'settings' as const, label: 'Settings', icon: <SettingsIcon size={26} />, badge: 0, cls: 'is-settings' },
  ];
  const latest = phone.notifications.filter((n) => !n.read).slice(-3).reverse();
  return (
    <div className="ph-home">
      <div className="ph-clock">
        <span>{time.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</span>
        <b>{time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '')}</b>
      </div>
      {latest.length > 0 && (
        <div className="ph-stack">
          {latest.map((n) => (
            <button key={n.id} className="ph-stack-item" onClick={() => {
              if (n.threadId) {
                const t = phone.threads.find((x) => x.id === n.threadId);
                open(t?.app === 'gram' ? { app: 'gram-dm', personaId: t.members[0] } : { app: 'thread', threadId: n.threadId });
              } else if (n.postId) open({ app: 'gram-post', postId: n.postId });
            }}>
              <span className={`ph-banner-app is-${n.app}`}>{n.app === 'gram' ? 'G' : <MessageCircle size={12} />}</span>
              <span className="ph-banner-body"><b>{n.title}</b><span>{n.body}</span></span>
            </button>
          ))}
        </div>
      )}
      <div className="ph-apps">
        {apps.map((a) => (
          <button key={a.id} className="ph-app-icon" aria-label={a.label} onClick={() => open({ app: a.id })}>
            <span className={`ph-app-tile ${a.cls}`}>{a.icon}{a.badge > 0 && <i>{a.badge > 99 ? '99+' : a.badge}</i>}</span>
            <span>{a.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Contacts() {
  const { phone, face, open } = usePhone();
  function textOne(contactId: string) {
    const t = phone.threads.find((x) => x.app === 'messages' && x.members.length === 1 && x.members[0] === contactId);
    open(t ? { app: 'thread', threadId: t.id } : { app: 'compose', to: [contactId] });
  }
  return (
    <div className="ph-app ph-messages">
      <header className="ph-bar ph-bar-large"><button className="ph-back" aria-label="Home" onClick={() => open({ app: 'home' })}><ChevronLeft size={20} /></button><h1>Contacts</h1><span /></header>
      <div className="ph-scroll">
        <div className="ph-me-card"><PhoneFace face={face('me')} size={56} /><span><b>{phone.owner.name}</b><em>My card</em></span></div>
        {phone.contacts.map((c) => (
          <button key={c.id} className="ph-row" onClick={() => textOne(c.id)}>
            <PhoneFace face={face(c.id)} size={40} />
            <span className="ph-row-main"><b>{c.name}</b>{c.note && <span className="ph-row-sub">{c.note}</span>}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Photos() {
  const { phone, open } = usePhone();
  const [viewing, setViewing] = useState<string | null>(null);
  const item = phone.gallery.find((g) => g.imageId === viewing);
  return (
    <div className="ph-app ph-photos">
      <header className="ph-bar ph-bar-large"><button className="ph-back" aria-label={viewing ? 'Back to Photos' : 'Home'} onClick={() => (viewing ? setViewing(null) : open({ app: 'home' }))}><ChevronLeft size={20} /></button><h1>{viewing ? '' : 'Photos'}</h1><span /></header>
      {item ? (
        <div className="ph-photo-view">
          <PhoneImage imageId={item.described ? undefined : item.imageId} text={item.text} size="full" />
          {!item.described && <p className="ph-fine">{item.text}</p>}
          <button className="ph-primary" onClick={() => open({ app: 'gram', tab: 'create', imageId: item.imageId })}><Camera size={15} /> Post to Gram</button>
        </div>
      ) : (
        <div className="ph-scroll">
          {!phone.gallery.length && <p className="ph-fine" style={{ padding: 20 }}>No photos yet. Take one from Messages or Gram.</p>}
          <div className="ph-gallery-grid">
            {phone.gallery.map((g) => <button key={g.imageId} onClick={() => setViewing(g.imageId)}><PhoneImage imageId={g.described ? undefined : g.imageId} text={g.text} size="tile" /></button>)}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Phone settings: two story switches that belong to this phone, and the camera,
 * which is an app-wide choice because it is a provider and a privacy decision.
 */
function PhoneSettingsApp() {
  const { phone, open, run, toast, busy } = usePhone();
  const { settings, saveSettings, secretKeys } = useApp();
  const cam = settings?.phone ?? DEFAULT_PHONE_SETTINGS;
  const hasOpenAi = secretKeys.includes('image.openai.apiKey');
  const hasOpenRouter = secretKeys.includes('image.openrouter.apiKey');
  const save = (patch: Partial<typeof cam>) => saveSettings({ phone: { ...cam, ...patch } }).catch(() => toast('Could not save camera settings.'));
  const [confirmReset, setConfirmReset] = useState(false);
  return (
    <div className="ph-app ph-settings">
      <header className="ph-bar ph-bar-large"><button className="ph-back" aria-label="Home" onClick={() => open({ app: 'home' })}><ChevronLeft size={20} /></button><h1>Settings</h1><span /></header>
      <div className="ph-scroll ph-form">
        <p className="ph-section">Story</p>
        <label className="ph-switch-row">
          <span><b>The story sees the phone</b><em>Characters know about the texts and posts they could have seen.</em></span>
          <input type="checkbox" role="switch" checked={phone.settings.tellStory} onChange={(e) => void run('', () => api.phone.settings(phone.chatId, { tellStory: e.target.checked }))} />
        </label>
        <label className="ph-switch-row">
          <span><b>People text first</b><em>After a turn, a decision model asks whether anyone apart from you would reach out. Needs the decision assistant.</em></span>
          <input type="checkbox" role="switch" checked={phone.settings.proactive} onChange={(e) => void run('', () => api.phone.settings(phone.chatId, { proactive: e.target.checked }))} />
        </label>
        {phone.settings.proactive && !settings?.decisionsEnabled && <p className="ph-fine">Turn on the decision assistant in API Connections for this to work.</p>}

        <p className="ph-section">Camera</p>
        <div className="ph-choice">
          {([
            ['openai', 'OpenAI', 'gpt-image-1-mini — cheapest GPT Image model'],
            ['openrouter', 'OpenRouter ZDR', 'A model OpenRouter lists as zero-retention'],
            ['main', 'Image connection', 'Whatever API Connections uses'],
            ['words', 'Words only', 'No image API. Every photo is written out in full'],
          ] as const).map(([id, label, hint]) => (
            <button key={id} className={cam.camera === id ? 'is-on' : ''} onClick={() => void save({ camera: id })}>
              <b>{label}</b><em>{hint}</em>
            </button>
          ))}
        </div>
        {cam.camera === 'openai' && (
          <>
            {!hasOpenAi && <p className="ph-fine">Add an OpenAI key under Image in API Connections (provider: OpenAI).</p>}
            <label className="ph-switch-row">
              <span>
                <b>My OpenAI organization has Zero Data Retention</b>
                <em>OpenAI lists image generation with gpt-image-1-mini as ZDR-eligible, but ZDR is switched on per organization by OpenAI after approval, and this app cannot check it. The camera stays off until you confirm.</em>
              </span>
              <input type="checkbox" role="switch" checked={cam.openaiZdrConfirmed} onChange={(e) => void save({ openaiZdrConfirmed: e.target.checked })} />
            </label>
          </>
        )}
        {cam.camera === 'openrouter' && (
          <>
            {!hasOpenRouter && <p className="ph-fine">Add an OpenRouter key under Image in API Connections (provider: OpenRouter).</p>}
            <label>Model<input className="ph-input" value={cam.openrouterModel} onChange={(e) => void save({ openrouterModel: e.target.value.trim() })} /></label>
            <p className="ph-fine">Every request is pinned to zero-data-retention routes; a model without one is refused, never downgraded. No OpenAI image model currently has a ZDR route on OpenRouter.</p>
          </>
        )}
        {cam.camera !== 'words' && <label>Quality
          <select className="ph-input" value={cam.quality} onChange={(e) => void save({ quality: e.target.value as typeof cam.quality })}>
            <option value="low">Low — cheapest</option><option value="medium">Medium</option><option value="high">High</option>
          </select>
        </label>}
        {cam.camera === 'words'
          ? <p className="ph-fine">Your text model describes each photo in detail, and people react to what it shows. This uses your text model only; no image is made.</p>
          : <p className="ph-fine">Photos are generated from words only. Nobody's picture is uploaded to make them, and photos you upload are described on this device.</p>}

        <p className="ph-section">Phone</p>
        {!confirmReset
          ? <button className="ph-row ph-danger" onClick={() => setConfirmReset(true)}>Reset this phone</button>
          : (
            <div className="ph-confirm">
              <p>Erase every text, post and follower on this phone? The story itself is not changed.</p>
              <button className="ph-row ph-danger" disabled={!!busy} onClick={() => void run('Resetting', () => api.phone.reset(phone.chatId))}>Erase phone</button>
              <button className="ph-row" onClick={() => setConfirmReset(false)}>Cancel</button>
            </div>
          )}
      </div>
    </div>
  );
}

/** For the chat page: pick up portraits for everyone who might appear. */
export function usePhoneAvatars(cards: { id: string; avatar?: string }[], extra?: { id?: string; avatar?: string }): Record<string, string | undefined> {
  return useMemo(() => {
    const out: Record<string, string | undefined> = {};
    for (const c of cards) out[c.id] = c.avatar;
    if (extra?.id) out[extra.id] = extra.avatar;
    return out;
  }, [cards, extra?.id, extra?.avatar]);
}
