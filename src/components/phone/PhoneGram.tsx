/**
 * Gram — the photo network on the in-story phone.
 *
 * Laid out like the app everyone already knows (feed, search, create, activity,
 * profile), because the point is that it feels like a real phone, not a
 * roleplay widget. The cast are real accounts on it; everyone else is a small
 * persona the setup pass wrote.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Bookmark, ChevronLeft, Clapperboard, Grid3x3, Heart, Home, Lock, MessageCircle, PlusSquare, Search, Send, Settings2, Trash2, UserRound, X,
} from 'lucide-react';
import type { GramPersona, GramPost } from '@shared/phone';
import { api, type PhonePhoto } from '../../api';
import { compact, shortAgo, useDraft, usePhone } from './context';
import { SoftReveal } from '../SoftReveal';
import { Presence } from '../motion/Presence';
import { useSlidingIndicator } from '../motion/useSlidingIndicator';
import { PhoneImage } from './PhoneImage';
import { PhoneFace } from './PhoneFace';
import { PhoneCamera } from './PhoneCamera';

type Tab = 'feed' | 'search' | 'create' | 'activity' | 'profile' | 'reels';

export function GramApp({ tab = 'feed', imageId, kind = 'post' }: { tab?: Tab; imageId?: string; kind?: 'post' | 'story' | 'reel' }) {
  const { open, phone, face } = usePhone();
  const go = (t: Tab) => open({ app: 'gram', tab: t });
  const unreadDms = phone.threads.filter((t) => t.app === 'gram').reduce((n, t) => n + Math.max(0, t.messages.length - t.readUpTo), 0);
  return (
    <div className="ph-app ph-gram">
      {tab === 'feed' && (
        <header className="ph-bar ph-gram-bar">
          <button className="ph-back" aria-label="Home" onClick={() => open({ app: 'home' })}><ChevronLeft size={20} /></button>
          <b className="ph-gram-logo">Gram</b>
          <button className="ph-icon ph-badged" onClick={() => open({ app: 'gram-dms' })} aria-label="Messages">
            <Send size={20} />{unreadDms > 0 && <i>{unreadDms}</i>}
          </button>
        </header>
      )}
      {/* Keyed by tab: each one starts at its own top and fades in under a still tab bar. */}
      <div key={tab} className="ph-scroll m-fade">
        {tab === 'feed' && <Feed />}
        {tab === 'search' && <Discover />}
        {tab === 'create' && <Create key={`${imageId ?? 'new'}:${kind}`} imageId={imageId} kind={kind} onDone={() => go('profile')} />}
        {tab === 'reels' && <><header className="ph-bar"><b>Reels</b><button className="ph-text-btn" onClick={() => open({ app: 'gram', tab: 'create', kind: 'reel' })}>Create reel</button></header>
          {!phone.gram.posts.some(p => p.kind === 'reel') && <p className="ph-fine" style={{ padding: 20 }}>Share a video to start the reel feed.</p>}
          {phone.gram.posts.filter(p => p.kind === 'reel').map(p => <PostCard key={p.id} post={p} compactComments />)}</>}
        {tab === 'activity' && <Activity />}
        {tab === 'profile' && <Profile />}
      </div>
      <nav className="ph-tabs">
        {([['feed', Home], ['search', Search], ['create', PlusSquare], ['reels', Clapperboard], ['activity', Heart], ['profile', UserRound]] as const).map(([t, Icon]) => (
          <button key={t} className={tab === t ? 'is-on' : ''} onClick={() => go(t)} aria-label={t}>
            {t === 'profile' ? <PhoneFace face={face('me')} size={24} ring={tab === t} /> : <Icon size={23} strokeWidth={tab === t ? 2.4 : 1.8} />}
            {t === 'activity' && phone.unread.notifications > 0 && <i className="ph-tab-dot" />}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Feed() {
  const { phone, face, open } = usePhone();
  const stories = phone.gram.posts.filter(p => p.kind === 'story');
  const storyAuthors = [...new Set(stories.map(p => p.author))];
  return (
    <>
      <div className="ph-stories">
        <button className="ph-story" onClick={() => open({ app: 'gram', tab: 'create', kind: 'story' })}>
          <PhoneFace face={face('me')} size={58} />
          <span>Your story</span>
        </button>
        {storyAuthors.map((who) => (
          <button key={who} className="ph-story" onClick={() => open({ app: 'gram-post', postId: stories.find(p => p.author === who)!.id })}>
            <PhoneFace face={face(who)} size={58} ring />
            <span>{face(who).handle ?? face(who).name}</span>
          </button>
        ))}
      </div>
      {!phone.gram.posts.length && (
        <div className="ph-empty">
          <p>Nothing posted yet.</p>
          <button className="ph-primary" onClick={() => open({ app: 'gram', tab: 'create' })}>Share your first post</button>
        </div>
      )}
      {phone.gram.posts.filter(p => !p.kind || p.kind === 'post').map((p) => <PostCard key={p.id} post={p} compactComments />)}
    </>
  );
}

function PostImage({ post, full }: { post: GramPost; full?: boolean }) {
  const { phone } = usePhone();
  const [broken, setBroken] = useState(false);
  if (!post.videoId) return <PhoneImage className="ph-post-img" imageId={post.imageId} text={post.imageText} size={full ? 'full' : 'card'} />;
  if (broken) return <div className="ph-post-img ph-media-error" role="status"><span>This video could not be loaded.</span><button type="button" className="ph-text-btn is-blue" onClick={() => setBroken(false)}>Try again</button></div>;
  return <video className="ph-post-img" src={`/api/phone/${encodeURIComponent(phone.chatId)}/media/${encodeURIComponent(post.videoId)}`} controls playsInline preload="metadata" aria-label={post.imageText} onError={() => setBroken(true)} />;
}

function PostCard({ post, compactComments }: { post: GramPost; compactComments?: boolean }) {
  const { phone, face, open, run, busy } = usePhone();
  const [sharing, setSharing] = useState(false);
  const author = post.author === 'me' ? face('me') : face(post.author);
  const liker = post.likedBy.map((id) => phone.gram.personas.find((p) => p.id === id)).find(Boolean);
  const shown = compactComments ? post.comments.slice(-2) : post.comments;
  return (
    <article className="ph-post">
      <header>
        <PhoneFace face={author} size={30} />
        <b>{post.author === 'me' ? phone.gram.account.handle : author.handle ?? author.name}</b>
        <em>{shortAgo(post.at, phone.now)}</em>
      </header>
      {post.videoId || !compactComments ? <PostImage post={post} full /> : <button className="ph-post-media" aria-label={`Open ${post.kind === 'story' ? 'story' : 'post'}: ${post.imageText}`} onClick={() => open({ app: 'gram-post', postId: post.id })}><PostImage post={post} /></button>}
      {post.kind === 'story' && <p className="ph-fine" style={{ padding: '0 14px' }}>Story · expires {post.expiresAt ? new Date(post.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in 24 hours'}</p>}
      <div className="ph-post-actions">
        <button aria-label={post.likedByMe ? 'Unlike' : 'Like'} aria-pressed={!!post.likedByMe} disabled={!!busy} onClick={() => void run('', () => api.phone.action(phone.chatId, { postId: post.id, action: 'like', value: !post.likedByMe }))}><Heart size={23} fill={post.likedByMe ? 'currentColor' : 'none'} className={post.likedByMe ? 'is-liked' : ''} /></button>
        <button onClick={() => open({ app: 'gram-post', postId: post.id })} aria-label="Comments"><MessageCircle size={23} /></button>
        <button aria-label="Share post" onClick={() => setSharing(true)}><Send size={22} /></button>
        <span />
        <button aria-label={post.savedByMe ? 'Unsave post' : 'Save post'} aria-pressed={!!post.savedByMe} disabled={!!busy} onClick={() => void run('', () => api.phone.action(phone.chatId, { postId: post.id, action: 'save', value: !post.savedByMe }))}><Bookmark size={22} fill={post.savedByMe ? 'currentColor' : 'none'} /></button>
      </div>
      <SoftReveal show={post.likes > 0}>
        <p className="ph-post-likes">
          {liker ? <>Liked by <b>{liker.handle}</b>{post.likes > 1 && <> and <b>{compact(post.likes - 1)} others</b></>}</> : <b>{compact(post.likes)} likes</b>}
        </p>
      </SoftReveal>
      {post.caption && <p className="ph-post-caption"><b>{author.handle ?? author.name}</b> {post.caption}</p>}
      {compactComments && post.comments.length > 2 && (
        <button className="ph-post-more" onClick={() => open({ app: 'gram-post', postId: post.id })}>View all {post.comments.length} comments</button>
      )}
      {shown.map((c) => (
        <p key={c.id} className="ph-post-comment"><b>{c.author === 'me' ? phone.gram.account.handle : face(c.author).handle}</b> {c.text}</p>
      ))}
      <Presence>{sharing && <>
        <div className="ph-scrim m-scrim" aria-hidden onClick={() => setSharing(false)} />
        <div className="ph-sheet m-sheet-bottom" role="dialog" aria-label="Share post"><div className="ph-sheet-head"><b>{busy === 'Sharing' ? 'Sending…' : 'Send to'}</b><button className="ph-icon" aria-label="Close share" data-close onClick={() => setSharing(false)}><X size={18} /></button></div>
        <div className="ph-scroll">
          {!phone.gram.personas.some(p => !p.blocked && !p.inactive) && <p className="ph-fine" style={{ padding: 16 }}>There is no one to send this to yet.</p>}
          {phone.gram.personas.filter(p => !p.blocked && !p.inactive).map(p => <button className="ph-row" key={p.id} disabled={!!busy}
          onClick={() => void run('Sharing', () => api.phone.share(phone.chatId, { postId: post.id, personaId: p.id })).then(ok => { if (ok) { setSharing(false); open({ app: 'gram-dm', personaId: p.id }); } })}><PhoneFace face={face(p.id)} size={35} /><span>{p.handle}</span></button>)}</div></div>
      </>}</Presence>
    </article>
  );
}

export function PostDetail({ postId }: { postId: string }) {
  const { phone, face, back, run, open, busy } = usePhone();
  const post = phone.gram.posts.find((p) => p.id === postId);
  const [text, setText] = useDraft(`${phone.chatId}:comment:${postId}`, '');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const sending = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!post) return <div className="ph-app ph-gram"><div className="ph-empty"><p>That post is gone.</p><button className="ph-primary" onClick={back}>Back</button></div></div>;
  async function send() {
    if (!text.trim() || busy || sending.current) return;
    const body = text.trim();
    sending.current = true;
    const ok = await run('Posting', () => api.phone.comment(phone.chatId, { postId, text: body, replyTo: replyTo ?? undefined }));
    if (ok) { setText(''); setReplyTo(null); }
    sending.current = false;
  }
  const parentOf = (id?: string) => (id ? post.comments.find((c) => c.id === id) : undefined);
  return (
    <div className="ph-app ph-gram">
      <header className="ph-bar"><button className="ph-back" aria-label="Back" onClick={back}><ChevronLeft size={20} /></button><b>{post.kind === 'story' ? 'Story' : post.kind === 'reel' ? 'Reel' : 'Post'}</b>
        {post.author === 'me' ? <button className="ph-icon" aria-label="Delete post" onClick={() => setConfirmDelete(true)}><Trash2 size={18} /></button> : <span />}</header>
      <SoftReveal show={confirmDelete}><div className="ph-confirm"><p>Delete this {post.kind ?? 'post'}?</p><button disabled={!!busy} className="ph-row ph-danger" onClick={() => void run('Deleting', () => api.phone.action(phone.chatId, { postId, action: 'delete' })).then(ok => { if (ok) back(); })}>{busy === 'Deleting' ? 'Deleting…' : 'Delete'}</button><button className="ph-row" onClick={() => setConfirmDelete(false)}>Cancel</button></div></SoftReveal>
      <div className="ph-scroll">
        <PostCard post={{ ...post, comments: [] }} />
        <div className="ph-comments">
          {!post.comments.length && <p className="ph-fine">No comments yet. They usually take a minute.</p>}
          {post.comments.map((c) => {
            const f = c.author === 'me' ? face('me') : face(c.author);
            const parent = parentOf(c.replyTo);
            return (
              <div key={c.id} className={`ph-comment${c.replyTo ? ' is-reply' : ''}`}>
                {c.author === 'me' ? <PhoneFace face={f} size={30} /> : <button aria-label={`View ${f.handle ?? f.name}'s profile`} onClick={() => open({ app: 'gram-user', personaId: c.author })}><PhoneFace face={f} size={30} /></button>}
                <div>
                  <p><b>{f.handle ?? f.name}</b> {parent && parent.author !== 'me' && <span className="ph-mention">@{face(parent.author).handle} </span>}{c.text}</p>
                  <span className="ph-comment-meta">
                    {shortAgo(c.at, phone.now)}{c.likes > 0 && ` · ${c.likes} like${c.likes === 1 ? '' : 's'}`}
                    {c.author !== 'me' && <button onClick={() => { setReplyTo(c.id); setText(`@${f.handle} `); }}>Reply</button>}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <form className="ph-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <PhoneFace face={face('me')} size={30} />
        <input className="ph-input ph-pill" value={text} disabled={!!busy} onChange={(e) => setText(e.target.value)} placeholder={replyTo ? 'Reply…' : 'Add a comment…'} />
        <button type="submit" className="ph-text-btn" disabled={!text.trim() || !!busy}>Post</button>
      </form>
    </div>
  );
}

function Create({ onDone, imageId, kind = 'post' }: { onDone: () => void; imageId?: string; kind?: 'post' | 'story' | 'reel' }) {
  const { phone, run, busy } = usePhone();
  const [photo, setPhoto] = useState<{ photo: PhonePhoto; preview: string } | null>(() => imageId ? {
    photo: { kind: 'gallery', imageId }, preview: phone.gallery.find((g) => g.imageId === imageId)?.text ?? 'Photo',
  } : null);
  const [camera, setCamera] = useState(!photo);
  const [caption, setCaption] = useDraft(`${phone.chatId}:caption`, '');
  const [format, setFormat] = useState(kind);
  const sharing = useRef(false);
  const picked = photo?.photo;
  const inWords = picked?.kind === 'gallery' && !!phone.gallery.find((g) => g.imageId === picked.imageId)?.described;
  async function share() {
    if (!photo || busy || sharing.current) return;
    sharing.current = true;
    const ok = await run('Posting', () => api.phone.post(phone.chatId, { caption: caption.trim(), photo: photo.photo, ...(format !== 'post' ? { kind: format } : {}) }));
    sharing.current = false;
    if (ok) { setCaption(''); onDone(); }
  }
  return (
    <div className="ph-create">
      <header className="ph-bar"><span /><b>New post</b><button className="ph-text-btn" disabled={!photo || !!busy} onClick={() => void share()}>Share</button></header>
      <div className="ph-choice">{(['post', 'story', 'reel'] as const).map(f => <button key={f} className={format === f ? 'is-on' : ''} aria-pressed={format === f} disabled={!!busy} onClick={() => { if (f === 'reel' || format === 'reel') { setPhoto(null); setCamera(true); } setFormat(f); }}>{f === 'post' ? 'Post' : f === 'story' ? 'Story · 24h' : 'Reel'}</button>)}</div>
      <button className="ph-create-photo" disabled={!!busy} onClick={() => setCamera(true)}>
        {photo
          ? photo.photo.kind === 'described' || inWords ? <PhoneImage text={photo.preview} /> : photo.photo.kind === 'gallery' ? <PhoneImage imageId={photo.photo.imageId} text={photo.preview} /> : photo.photo.kind === 'upload' ? <img src={photo.photo.dataUrl} alt={photo.preview} /> : photo.photo.kind === 'video' ? <span>Video · {photo.preview}</span> : <span>📷 {photo.preview}</span>
          : <span>Tap to take or choose a photo</span>}
      </button>
      <textarea className="ph-input" rows={4} disabled={!!busy} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Write a caption…" />
      <p className="ph-fine">
        {phone.gram.account.private ? 'Your account is private: only your followers will see this.' : 'Your account is public: anyone can see and react to this.'}
        {' '}People react over the next few minutes, and the story knows who looked.
      </p>
      <SoftReveal show={!!busy}><p className="ph-busy" role="status">{busy}…</p></SoftReveal>
      <Presence>{camera && <PhoneCamera key={format} video={format === 'reel'} title={format === 'reel' ? 'New reel' : 'New post'} onClose={() => setCamera(false)} onPick={(p, preview) => { setPhoto({ photo: p, preview }); setCamera(false); }} />}</Presence>
    </div>
  );
}

function Discover() {
  const { phone, face, open } = usePhone();
  const [q, setQ] = useState('');
  const people = useMemo(() => phone.gram.personas
    .filter((p) => !q.trim() || `${p.handle} ${p.displayName}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(!!b.characterId) - Number(!!a.characterId) || b.followers - a.followers), [phone.gram.personas, q]);
  return (
    <div className="ph-discover">
      <div className="ph-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" /></div>
      {people.map((p) => (
        <button key={p.id} className="ph-row" onClick={() => open({ app: 'gram-user', personaId: p.id })}>
          <PhoneFace face={face(p.id)} size={44} ring={!!p.characterId} />
          <span className="ph-row-main">
            <b>{p.handle}</b>
            <span className="ph-row-sub">{p.displayName}{p.characterId ? ' · in your story' : ''}{p.followsMe ? ' · follows you' : ''}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function Activity() {
  const { phone, face, open, run, minimized } = usePhone();
  const items = phone.notifications.filter((n) => n.app === 'gram').slice().reverse();
  const unread = items.some((n) => !n.read);
  // Opening the tab reads what is there, once per change in what is unread.
  useEffect(() => { if (unread && !minimized) void run('', () => api.phone.read(phone.chatId, { notifications: true })); }, [unread, phone.chatId, run, minimized]);
  return (
    <div className="ph-activity">
      <h2 className="ph-h">Notifications</h2>
      {!items.length && <p className="ph-fine">Likes, comments and follows show up here.</p>}
      {items.map((n) => {
        const persona = phone.gram.personas.find((p) => `@${p.handle}` === n.title);
        return (
          <button key={n.id} className={`ph-row${n.read ? '' : ' is-unread'}`}
            onClick={() => (n.postId ? open({ app: 'gram-post', postId: n.postId }) : persona ? open({ app: 'gram-dm', personaId: persona.id }) : undefined)}>
            <PhoneFace face={persona ? face(persona.id) : { name: n.title, hue: 200 }} size={40} />
            <span className="ph-row-main"><span><b>{n.title.replace(/^@/, '')}</b> {n.body}</span><em className="ph-row-sub">{shortAgo(n.at, phone.now)}</em></span>
          </button>
        );
      })}
    </div>
  );
}

function ProfileHead({ name, handle, bio, posts, followers, following, isPrivate, faceNode, onFollowers, onFollowing }: {
  name: string; handle: string; bio: string; posts: number; followers: number; following: number; isPrivate: boolean;
  faceNode: ReactNode; onFollowers?: () => void; onFollowing?: () => void;
}) {
  return (
    <div className="ph-profile-head">
      <div className="ph-profile-top">
        {faceNode}
        <div className="ph-profile-counts">
          <span><b>{compact(posts)}</b>posts</span>
          <button onClick={onFollowers} disabled={!onFollowers}><b>{compact(followers)}</b>followers</button>
          <button onClick={onFollowing} disabled={!onFollowing}><b>{compact(following)}</b>following</button>
        </div>
      </div>
      <p className="ph-profile-name">{name} {isPrivate && <Lock size={12} />}</p>
      {bio && <p className="ph-profile-bio">{bio}</p>}
      <p className="ph-fine">@{handle}</p>
    </div>
  );
}

function Grid({ posts }: { posts: GramPost[] }) {
  const { open } = usePhone();
  if (!posts.length) return <p className="ph-fine" style={{ textAlign: 'center', padding: 24 }}>No posts yet.</p>;
  return (
    <div className="ph-grid">
      {posts.map((p) => (
        <button key={p.id} onClick={() => open({ app: 'gram-post', postId: p.id })} title={p.caption || p.imageText}>
          <PhoneImage imageId={p.imageId} text={p.imageText} size="tile" />
        </button>
      ))}
    </div>
  );
}

function Profile() {
  const { phone, open, face } = usePhone();
  const a = phone.gram.account;
  const mine = phone.gram.posts.filter((p) => p.author === 'me');
  const [collection, setCollection] = useState<'posts' | 'saved' | 'reels'>('posts');
  const gridTabs = useSlidingIndicator();
  const shown = collection === 'saved' ? phone.gram.posts.filter(p => p.savedByMe) : mine.filter(p => collection === 'reels' ? p.kind === 'reel' : !p.kind || p.kind === 'post');
  return (
    <div className="ph-profile">
      <header className="ph-bar"><span /><b>{a.private && <Lock size={13} />} {a.handle}</b><button className="ph-icon" onClick={() => open({ app: 'gram-edit' })} aria-label="Edit profile"><Settings2 size={19} /></button></header>
      <ProfileHead name={a.displayName} handle={a.handle} bio={a.bio} posts={mine.length} followers={a.followers} following={a.following} isPrivate={a.private}
        faceNode={<PhoneFace face={face('me')} size={78} ring />}
        onFollowers={() => open({ app: 'gram-people', list: 'followers' })} onFollowing={() => open({ app: 'gram-people', list: 'following' })} />
      <div className="ph-profile-buttons">
        <button onClick={() => open({ app: 'gram-edit' })}>Edit profile</button>
        <button onClick={() => open({ app: 'gram-dms' })}>Messages</button>
      </div>
      <div ref={gridTabs} className="ph-grid-tabs m-underline">{(['posts', 'saved', 'reels'] as const).map(c => <button key={c} aria-label={c} aria-pressed={collection === c} className={collection === c ? 'is-on' : ''} onClick={() => setCollection(c)}>{c === 'posts' ? <Grid3x3 size={20} /> : c === 'saved' ? <Bookmark size={20} /> : <Clapperboard size={20} />}</button>)}</div>
      <div key={collection} className="m-fade"><Grid posts={shown} /></div>
    </div>
  );
}

export function UserProfile({ personaId }: { personaId: string }) {
  const { phone, face, back, open, run } = usePhone();
  const p = phone.gram.personas.find((x) => x.id === personaId);
  const [pending, setPending] = useState('');
  const [asking, setAsking] = useState<'' | 'remove' | 'block'>('');
  if (!p) return <div className="ph-app ph-gram"><div className="ph-empty"><p>Account not found.</p><button className="ph-primary" onClick={back}>Back</button></div></div>;
  const change = async (what: string, fn: Parameters<typeof run>[1]) => {
    setPending(what);
    if (await run('', fn)) setAsking('');
    setPending('');
  };
  const posts = phone.gram.posts.filter(post => post.author === personaId && post.kind !== 'story');
  return (
    <div className="ph-app ph-gram">
      <header className="ph-bar"><button className="ph-back" aria-label="Back" onClick={back}><ChevronLeft size={20} /></button><b>{p.handle}</b><span /></header>
      <div className="ph-scroll">
        <ProfileHead name={p.displayName} handle={p.handle} bio={p.bio || (p.characterId ? '' : p.vibe)} posts={posts.length}
          followers={p.followers} following={Math.round(p.followers * 0.8 + 40)} isPrivate={false}
          faceNode={<PhoneFace face={face(p.id)} size={78} ring={!!p.characterId} />} />
        {p.followsMe && <p className="ph-fine" style={{ padding: '0 16px' }}>Follows you{p.characterId ? ' · in your story' : ''}</p>}
        <div className="ph-profile-buttons">
          <button className={p.iFollow ? '' : 'is-primary'} disabled={!!pending} aria-busy={pending === 'follow'} onClick={() => void change('follow', () => api.phone.relation(phone.chatId, { personaId, iFollow: !p.iFollow }))}>
            {p.iFollow ? 'Following' : p.followsMe ? 'Follow back' : 'Follow'}
          </button>
          <button onClick={() => open({ app: 'gram-dm', personaId })}>Message</button>
        </div>
        {p.followsMe && (
          <button className="ph-row ph-danger" disabled={!!pending} onClick={() => setAsking('remove')}>
            Remove follower
          </button>
        )}
        {!p.followsMe && p.characterId && (
          <button className="ph-row" disabled={!!pending} onClick={() => void change('let', () => api.phone.relation(phone.chatId, { personaId, followsMe: true }))}>
            Let {p.displayName} follow you
          </button>
        )}
        <button className="ph-row ph-danger" disabled={!!pending} onClick={() => (p.blocked ? void change('block', () => api.phone.block(phone.chatId, personaId, false)) : setAsking('block'))}>{p.blocked ? 'Unblock account' : 'Block account'}</button>
        <SoftReveal show={!!asking}>
          <div className="ph-confirm">
            <p>{asking === 'block' ? `Block @${p.handle}?` : `Remove @${p.handle} from your followers?`}</p>
            <button className="ph-row ph-danger" disabled={!!pending} onClick={() => void change(asking, () => (asking === 'block'
              ? api.phone.block(phone.chatId, personaId, true)
              : api.phone.relation(phone.chatId, { personaId, followsMe: false })))}>{pending === 'block' || pending === 'remove' ? 'Working…' : asking === 'block' ? 'Block' : 'Remove'}</button>
            <button className="ph-row" onClick={() => setAsking('')}>Cancel</button>
          </div>
        </SoftReveal>
        {p.inactive && <p className="ph-fine" style={{ padding: '0 16px' }}>Away from the current cast.</p>}
        {!p.blocked && <Grid posts={posts} />}
      </div>
    </div>
  );
}

export function GramDms() {
  const { phone, face, back, open } = usePhone();
  const threads = phone.threads.filter((t) => t.app === 'gram' && t.messages.length).sort((a, b) => (b.messages.at(-1)?.at ?? 0) - (a.messages.at(-1)?.at ?? 0));
  return (
    <div className="ph-app ph-gram">
      <header className="ph-bar"><button className="ph-back" aria-label="Back" onClick={back}><ChevronLeft size={20} /></button><b>{phone.gram.account.handle}</b><span /></header>
      <div className="ph-scroll">
        {!threads.length && <p className="ph-fine" style={{ padding: 20 }}>No messages. When someone slides into your DMs, it shows up here.</p>}
        {threads.map((t) => {
          const f = face(t.members[0]);
          const last = t.messages.at(-1)!;
          const unread = t.messages.length > t.readUpTo;
          return (
            <button key={t.id} className={`ph-row${unread ? ' is-unread' : ''}`} onClick={() => open({ app: 'gram-dm', personaId: t.members[0] })}>
              <PhoneFace face={f} size={50} />
              <span className="ph-row-main">
                <b>{f.handle ?? f.name}</b>
                <span className="ph-row-sub">{phone.typing[t.id] ? 'typing…' : `${last.from === 'me' ? 'You: ' : ''}${last.text ?? 'Sent a photo'} · ${shortAgo(last.at, phone.now)}`}</span>
              </span>
              {unread && <i className="ph-dot ph-dot-right" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PeopleList({ list }: { list: 'followers' | 'following' }) {
  const { phone, face, back, open, run } = usePhone();
  const [people, setPeople] = useState<GramPersona[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** The row being removed, the row asking to be sure, and the rows on their way out. */
  const [acting, setActing] = useState('');
  const [asking, setAsking] = useState('');
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const fetching = useRef(false);
  const version = useRef(0);
  async function load(offset: number) {
    if (fetching.current) return;
    const rev = version.current;
    fetching.current = true; setLoading(true); setError('');
    try {
      const page = await api.phone.people(phone.chatId, list, offset);
      if (rev !== version.current) return;
      setPeople(old => offset ? [...old, ...page.people.filter(p => !old.some(x => x.id === p.id))] : page.people);
      setTotal(page.total); setNext(page.next); setLoaded(true);
    } catch { if (rev === version.current) setError('Could not load people. Try again.'); }
    finally { if (rev === version.current) { fetching.current = false; setLoading(false); } }
  }
  useEffect(() => { void load(0); return () => { version.current++; fetching.current = false; }; }, [phone.chatId, list]);
  const show = (p: GramPersona) => void run('', () => api.phone.get(phone.chatId)).then(ok => { if (ok) open({ app: 'gram-user', personaId: p.id }); });
  const act = async (p: GramPersona) => {
    if (acting) return;
    setActing(p.id); setAsking('');
    const ok = await run('', () => api.phone.relation(phone.chatId, { personaId: p.id, ...(list === 'followers' ? { followsMe: false } : { iFollow: false }) }));
    setActing('');
    if (!ok) return;
    // The row leaves in place; the pages after it now start one earlier.
    setGone((g) => new Set(g).add(p.id));
    setTotal((n) => Math.max(0, n - 1));
    setNext((n) => (n === null ? null : Math.max(0, n - 1)));
  };
  return (
    <div className="ph-app ph-gram">
      <header className="ph-bar"><button className="ph-back" aria-label="Back" onClick={back}><ChevronLeft size={20} /></button><b>{list === 'followers' ? 'Followers' : 'Following'}</b><span /></header>
      <div className="ph-scroll">
        <p className="ph-fine" style={{ padding: '6px 16px' }}>{loaded ? `${compact(total)} ${list}` : '\u00a0'}</p>
        {loaded && !people.some((p) => !gone.has(p.id)) && next === null && <p className="ph-fine m-fade" style={{ padding: '0 16px' }}>{list === 'followers' ? 'No followers yet.' : 'You are not following anyone.'}</p>}
        {people.map((p) => (
          <SoftReveal key={p.id} show={!gone.has(p.id)}>
          <div className="ph-row">
            <button className="ph-row-link" onClick={() => show(p)}>
              <PhoneFace face={{ name: p.displayName, handle: p.handle, hue: p.hue, src: face(p.id).src }} size={44} ring={!!p.characterId} />
              <span className="ph-row-main"><b>{p.handle}</b><span className="ph-row-sub">{p.displayName}{p.characterId ? ' · in your story' : ''}</span></span>
            </button>
            {asking === p.id
              ? <span className="ph-ask m-fade"><button className="ph-chip ph-danger" onClick={() => void act(p)}>Remove?</button><button className="ph-icon" aria-label="Keep follower" onClick={() => setAsking('')}><X size={15} /></button></span>
              : <button className="ph-chip" disabled={!!acting} aria-busy={acting === p.id} onClick={() => (list === 'followers' ? setAsking(p.id) : void act(p))}>{acting === p.id ? '…' : list === 'followers' ? 'Remove' : 'Following'}</button>}
          </div>
          </SoftReveal>
        ))}
        {error && <p role="alert" className="ph-fine" style={{ padding: 16 }}>{error}</p>}
        {(next !== null || error) && <button className="ph-row" disabled={loading} onClick={() => void load(error ? next ?? 0 : next!)}>{loading ? 'Loading…' : error ? 'Retry' : 'Load more'}</button>}
      </div>
    </div>
  );
}

export function EditProfile() {
  const { phone, back, run, busy } = usePhone();
  const a = phone.gram.account;
  const [name, setName] = useState(a.displayName);
  const [handle, setHandle] = useState(a.handle);
  const [bio, setBio] = useState(a.bio);
  const [priv, setPriv] = useState(a.private);
  const problem = !name.trim() ? 'A name is needed.' : !handle.trim() ? 'A username is needed.' : '';
  async function save() {
    if (problem || busy) return;
    const ok = await run('Saving', () => api.phone.account(phone.chatId, { displayName: name, handle, bio, private: priv }));
    if (ok) back();
  }
  return (
    <div className="ph-app ph-gram">
      <header className="ph-bar"><button className="ph-text-btn" onClick={back}>Cancel</button><b>Edit profile</b><button className="ph-text-btn is-blue" disabled={!!problem || !!busy} onClick={() => void save()}>{busy === 'Saving' ? 'Saving…' : 'Done'}</button></header>
      <div className="ph-scroll ph-form">
        <SoftReveal show={!!problem}><p className="ph-error" role="status">{problem}</p></SoftReveal>
        <label>Name<input className="ph-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
        <label>Username<input className="ph-input" value={handle} onChange={(e) => setHandle(e.target.value)} maxLength={24} /></label>
        <label>Bio<textarea className="ph-input" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={150} /></label>
        <label className="ph-switch-row">
          <span><b>Private account</b><em>Only approved followers see your posts. The story notices if you switch.</em></span>
          <input type="checkbox" role="switch" checked={priv} onChange={(e) => setPriv(e.target.checked)} />
        </label>
      </div>
    </div>
  );
}
