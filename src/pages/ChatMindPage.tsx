/**
 * The memory of a whole conversation.
 *
 * A group has one scene but several minds, each remembering it from inside their
 * own head. The chat's Brain button used to open exactly one of them — whichever
 * character happened to be next to speak — so the rest of the cast's memory was
 * unreachable without guessing. This is the roster: what everyone is carrying,
 * how close each is to their next consolidation, and one set of dials for all of
 * them. Any face opens that mind in full.
 *
 * Route: `/mind/:chatId`. One character's mind stays at `/mind/:chatId/:characterId`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity, Brain, ChevronLeft, MessageSquare, RefreshCw, TriangleAlert, VolumeX,
} from 'lucide-react';
import {
  api, type BrainConfigFields, type BrainJob, type ChatMindMember, type ChatMindOverview,
} from '../api';
import { Avatar } from '../components/Avatar';
import { useMergedSave } from '../lib/useMergedSave';
import { BrainJobProgress } from '../components/BrainJobProgress';
import { GlobeLoader } from '../components/GlobeLoader';
import { SoftReveal } from '../components/SoftReveal';
import { PaceControl, SettingRow, ShareControl, ToggleRow } from '../components/mind/SettingRow';

const MAX_SHARE = 1 / 3;

export function ChatMindPage() {
  const { chatId } = useParams<{ chatId: string }>();
  const nav = useNavigate();

  const [data, setData] = useState<ChatMindOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  /** Reading the memory failed. Separate, so a background refresh cannot wipe an action's error. */
  const [loadError, setLoadError] = useState('');
  const [note, setNote] = useState('');
  const noteTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);
  const [starting, setStarting] = useState(false);
  /** The run in flight (or the one that just finished, until dismissed). */
  const [job, setJob] = useState<BrainJob | null>(null);

  const load = useCallback(async () => {
    if (!chatId) return;
    try {
      setData(await api.brain.chat(chatId));
      setLoadError('');
    } catch (err: any) {
      setLoadError(err?.message ?? 'Could not read this conversation’s memory.');
    } finally {
      setLoading(false);
    }
  }, [chatId]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Passes run in the background on a timer, so a screen that never refreshes
   * shows a stale "3 messages until the next pass" forever.
   */
  useEffect(() => {
    const t = setInterval(() => { void load(); }, 20_000);
    return () => clearInterval(t);
  }, [load]);

  // A run started elsewhere (or before a reload) still belongs on this screen.
  useEffect(() => {
    if (!chatId) return;
    api.brain.activeJob(chatId).then((j) => { if (j) setJob(j); }).catch(() => undefined);
  }, [chatId]);

  /**
   * Follow a live run closely — a bar that updates every 20s is not a bar. The
   * poll stops the moment the run does, and refreshes the cast one last time so
   * the new memory counts land.
   */
  useEffect(() => {
    if (!job || (job.status !== 'planning' && job.status !== 'running')) return;
    let cancelled = false;
    const t = setInterval(async () => {
      try {
        const next = await api.brain.job(job.id);
        if (cancelled) return;
        setJob(next);
        if (next.status !== 'planning' && next.status !== 'running') void load();
      } catch {
        // The server forgot the run (restart, or it aged out). The work is on
        // disk regardless, so drop the bar and re-read the real state.
        if (!cancelled) { setJob(null); void load(); }
      }
    }, 900);
    return () => { cancelled = true; clearInterval(t); };
  }, [job, load]);

  function patchAll(patch: Partial<BrainConfigFields>) {
    // Optimistic: the dials must not lag a round trip.
    setData((d) => d && ({
      ...d,
      chatConfig: { ...d.chatConfig, ...patch },
      shared: { ...d.shared, ...patch },
      resolved: { ...d.resolved, ...patch },
      members: d.members.map((m) => ({
        ...m,
        cadence: patch.updateEveryMessages ?? m.cadence,
        config: m.config && { ...m.config, ...patch },
      })),
    }));
    savePatch(patch);
  }

  const savePatch = useMergedSave<Partial<BrainConfigFields>>(async (patch) => {
    if (!chatId) return;
    try {
      const res = await api.brain.chatConfig(chatId, patch);
      setNote(res.applied
        ? `Applied to ${res.applied} mind${res.applied === 1 ? '' : 's'}`
        : 'Saved — minds born here will start with this');
      window.clearTimeout(noteTimer.current);
      noteTimer.current = window.setTimeout(() => setNote(''), 2500);
    } catch (err: any) {
      setError(err?.message ?? 'Could not save memory settings.');
      await load();
    }
  });

  async function consolidateAll(force = false) {
    if (!chatId || starting) return;
    setError('');
    setStarting(true);
    try {
      // Returns immediately with a job; the bar takes over from here.
      setJob(await api.brain.chatConsolidate(chatId, force));
    } catch (err: any) {
      setError(err?.message ?? 'Consolidation failed.');
    } finally {
      setStarting(false);
    }
  }

  async function cancelRun() {
    if (!job) return;
    try {
      setJob(await api.brain.cancelJob(job.id));
    } catch (err: any) {
      // The bar stays: the run may well still be going.
      setError(`Could not stop the run: ${err?.message ?? 'no connection'}.`);
    }
  }

  if (!chatId) return <div className="mind-empty">No conversation selected.</div>;

  if (loading) {
    return (
      <div key="loading" className="mind-empty m-fade">
        <GlobeLoader size={36} />
        <p className="t-caption">Reading the cast’s memory…</p>
      </div>
    );
  }

  // Nothing was read: say that, instead of claiming an empty cast.
  if (!data) {
    return (
      <div key="failed" className="mind-empty m-rise" role="alert">
        <TriangleAlert size={28} strokeWidth={1.6} aria-hidden />
        <p className="t-caption">{loadError || 'Could not read this conversation’s memory.'}</p>
        <div className="chat-load-error-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setLoading(true); void load(); }}>Retry</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => nav(`/chat/${chatId}`)}>Back</button>
        </div>
      </div>
    );
  }

  const cfg = data.resolved;
  const banner = error || loadError;
  const running = !!job && (job.status === 'planning' || job.status === 'running');
  const withBrains = data?.members.filter((m) => m.hasBrain).length ?? 0;
  const totalMemories = data?.members.reduce((s, m) => s + (m.summary?.counts.total ?? 0), 0) ?? 0;

  return (
    <div key="page" className="mind-page mind-cast-page m-fade">
      <header className="mind-head">
        <button className="icon-btn mind-back" onClick={() => nav(-1)} title="Back"><ChevronLeft size={20} /></button>
        <span className="mind-head-icon"><Brain size={22} strokeWidth={1.6} /></span>
        <div className="mind-head-meta">
          <h1 className="mind-title">Memory of this scene</h1>
          <p className="t-caption mind-index-sub">
            <button className="mind-chatlink" onClick={() => nav(`/chat/${chatId}`)} title="Back to the conversation">
              <MessageSquare size={12} /> {data?.chatTitle ?? 'this conversation'}
            </button>
            <span>
              {withBrains} of {data?.members.length ?? 0} remembering · {totalMemories} memories
            </span>
          </p>
        </div>
        <span style={{ flex: 1 }} />
        <div className="btn-row">
          <button className="btn btn-secondary btn-sm" disabled={running || starting} onClick={() => void consolidateAll(false)}>
            <span className="m-stack">
              <span data-off={running || starting ? true : undefined}><Activity size={14} /> Consolidate all</span>
              <span data-off={running || starting ? undefined : true}><GlobeLoader size={13} /> Running…</span>
            </span>
          </button>
          <button
            className="btn btn-ghost btn-sm"
            disabled={running || starting}
            title="Re-read this conversation from the very start, for every character"
            onClick={() => void consolidateAll(true)}
          >
            <RefreshCw size={13} /> Re-read all
          </button>
        </div>
      </header>

      <div className="mind-scroll">
      <SoftReveal show={!!job}>
        {job && (
          <div className="mind-cast-progress">
            <BrainJobProgress job={job} onCancel={cancelRun} onDismiss={() => setJob(null)} />
          </div>
        )}
      </SoftReveal>

      <SoftReveal show={!!banner}>
        <div className="mind-banner" role="alert">
          <TriangleAlert size={15} /> {banner}
          <span className="chat-banner-actions">
            {loadError && !error && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>Retry</button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setError(''); setLoadError(''); }}>Dismiss</button>
          </span>
        </div>
      </SoftReveal>
      <SoftReveal show={!!note}>
        <p className="t-caption mind-cast-note" role="status">{note}</p>
      </SoftReveal>

      <SoftReveal show={!data.globalEnabled}>
        <div className="mind-banner">
          <TriangleAlert size={15} /> Memory is switched off globally — open the Memory drawer to turn
          it back on. Nothing here is deleted meanwhile.
        </div>
      </SoftReveal>

      <section className="mind-cast">
        {data?.members.map((m) => (
          <CastMindCard
            key={m.characterId}
            member={m}
            onOpen={() => nav(`/mind/${encodeURIComponent(chatId)}/${encodeURIComponent(m.characterId)}`)}
          />
        ))}
        {!data.members.length && (
          <p className="t-caption">No characters in this conversation yet.</p>
        )}
      </section>

      {cfg && (
        <section className="set-card" aria-label="Memory settings">
          <header className="set-card-head">
            <h2>Memory settings</h2>
            <p>
              For everyone in this conversation, and anyone who joins later. You can still tune one
              mind on its own page.
            </p>
          </header>
          <SettingRow
            label="How often memory forms"
            hint="How many new messages each character waits for before working out what they will keep. Each pass is one call to your utility model, per character."
          >
            <PaceControl
              value={cfg.updateEveryMessages}
              note={data && data.shared.updateEveryMessages === undefined ? 'mixed across the cast' : undefined}
              onChange={(n) => patchAll({ updateEveryMessages: n })}
            />
          </SettingRow>
          <SettingRow
            label="Share of the model’s context"
            hint="How much of the prompt memory may fill. Only the character who is speaking has their memory loaded, so this is per reply, not per cast."
          >
            <ShareControl value={cfg.shareOfContext} max={MAX_SHARE} onChange={(n) => patchAll({ shareOfContext: n })} />
          </SettingRow>
          <ToggleRow
            label="Update in the background"
            hint="Characters keep their memory current as you play. Off: memory only forms when you press Consolidate."
            checked={cfg.autoUpdate}
            onChange={(on) => patchAll({ autoUpdate: on })}
          />
          <ToggleRow
            label="Characters in this scene remember"
            hint="Off: this conversation stops forming memory. Nothing already learned is lost."
            checked={cfg.enabled}
            onChange={(on) => patchAll({ enabled: on })}
          />
          <ToggleRow
            label="Allow trauma encoding"
            hint="Extreme, uncontrollable events leave a separate sensory trace that resists forgetting, alongside a weaker account of what happened."
            checked={cfg.traumaEnabled}
            onChange={(on) => patchAll({ traumaEnabled: on })}
          />
          <ToggleRow
            label="Allow intrusions"
            hint="Those traces can surface unbidden when the scene matches them."
            checked={cfg.intrusionsEnabled}
            onChange={(on) => patchAll({ intrusionsEnabled: on })}
          />
        </section>
      )}
      </div>
    </div>
  );
}

/** One character's memory at a glance — and the way into the full mind. */
function CastMindCard({ member, onOpen }: { member: ChatMindMember; onOpen: () => void }) {
  const s = member.summary;
  const due = member.pending >= member.cadence;

  return (
    <button
      type="button"
      className={`mind-cast-card${member.hasBrain ? '' : ' is-blank'}`}
      onClick={onOpen}
      title={member.hasBrain
        ? `Open ${member.name}'s mind — memories, psyche, story, log`
        : `${member.name} has not started remembering here yet — open to build their baseline`}
    >
      <span className="mind-cast-card-top">
        <Avatar
          src={member.avatar}
          name={member.name}
          characterId={member.characterId}
          size={44}
          shape="square"
          interactive={false}
        />
        <span className="mind-cast-card-meta">
          <span className="mind-cast-card-name">
            <b>{member.name}</b>
            {member.muted && <VolumeX size={13} aria-label="muted" />}
          </span>
          <span className="mind-cast-card-mood">
            {s
              ? s.enabled ? `Feeling ${s.mood.label}` : 'Memory paused'
              : member.missingCard
                ? 'Card missing from the library'
                : member.muted ? 'Muted, so no memory forms' : 'No memory here yet'}
          </span>
        </span>
      </span>
      {s && (
        <>
          <span className="mind-cast-card-stats">
            <span><b>{s.counts.total}</b> {s.counts.total === 1 ? 'memory' : 'memories'}</span>
            <span><b>{s.counts.active}</b> active</span>
            <span><b>{s.counts.people}</b> {s.counts.people === 1 ? 'person' : 'people'}</span>
          </span>
          <span className={`mind-cast-card-pass${due ? ' is-due' : ''}`}>
            <span className="mind-cast-card-bar"><i style={{ width: `${Math.min(100, (member.pending / Math.max(1, member.cadence)) * 100)}%` }} /></span>
            <span>
              {member.pending === 0
                ? 'Up to date'
                : due ? `${member.pending} unread, pass due` : `${member.pending} of ${member.cadence} until next pass`}
            </span>
          </span>
        </>
      )}
    </button>
  );
}
