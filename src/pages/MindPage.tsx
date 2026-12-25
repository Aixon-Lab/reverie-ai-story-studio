/**
 * The Mind — one character's memory inside one conversation.
 *
 * A brain is scoped to a chat: the same character in another chat is a
 * different person who has not lived through what happened here. The route is
 * therefore `/mind/:chatId/:characterId`.
 *
 * Four views over one brain:
 *   Network  the associative graph (2D / 3D), with a full node inspector
 *   Psyche   temperament drift vs. disposition, mood, goals, relationships
 *   Story    chapters → memories in time, with the emotional trace
 *   Log      every consolidation pass, so nothing the engine did is a mystery
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Activity, Brain, ChevronLeft, ChevronRight, Clock, Gauge, MessageSquare, Network, Pin, RotateCcw,
  ScrollText, Search, Trash2, TriangleAlert, Users,
} from 'lucide-react';
import {
  api, type BrainAuditEntry, type BrainGraph, type BrainGraphNode, type BrainJob,
  type BrainNodeDetail, type BrainRecallHit, type BrainSummary, type ModelLimits,
} from '../api';
import { LifePanel } from '../components/mind/LifePanel';
import { PaceControl, SettingRow, ShareControl, ToggleRow } from '../components/mind/SettingRow';
import { BrainJobProgress } from '../components/BrainJobProgress';
import {
  EmotionArc, GoalBars, KindBars, PeopleMatrix, PolarityBar, TemperamentRadar, TraitTable, VitalsStrip, type TraitRow,
} from '../components/PsycheViz';
import { IconAi } from '../components/Icons';
import { GlobeLoader } from '../components/GlobeLoader';
import { useApp } from '../store';
import { Avatar } from '../components/Avatar';
import { useMergedSave } from '../lib/useMergedSave';
import { MemoryGraph, MEMORY_EDGE_COLORS } from '../components/MemoryGraph';
import { useConfirm } from '../components/ConfirmDialog';
import { LearnedSkillsPanel } from '../components/LearnedSkillsPanel';
import { SoftReveal } from '../components/SoftReveal';
import { useSlidingIndicator } from '../components/motion/useSlidingIndicator';
import { AsyncButton } from '../components/pageKit';

type Tab = 'network' | 'life' | 'psyche' | 'story' | 'learning' | 'log';

const KIND_LABEL: Record<string, string> = {
  episodic: 'Episodes',
  semantic: 'Knowledge',
  schema: 'Beliefs',
  identity: 'Formative',
  sensory: 'Trauma',
  relational: 'Relationships',
  procedural: 'Habits',
};

const TRAIT_LABEL: Record<string, [string, string]> = {
  warmth: ['Cold', 'Warm'],
  dominance: ['Deferential', 'Commanding'],
  volatility: ['Steady', 'Volatile'],
  trust: ['Guarded', 'Trusting'],
  courage: ['Fearful', 'Fearless'],
  openness: ['Rigid', 'Curious'],
  conscientiousness: ['Careless', 'Disciplined'],
  selfWorth: ['Insecure', 'Self-assured'],
};

export function MindPage() {
  const { chatId, characterId } = useParams<{ chatId: string; characterId: string }>();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const confirm = useConfirm();
  const { characters, chats } = useApp();

  const [graph, setGraph] = useState<BrainGraph | null>(null);
  const [limits, setLimits] = useState<ModelLimits | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'network');
  const [mode, setMode] = useState<'2d' | '3d'>('3d');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const networkRef = useRef<HTMLDivElement>(null);
  /* On narrow windows the whole tab scrolls; bring the opened memory into view. */
  useEffect(() => { if (selectedId) networkRef.current?.scrollTo({ top: 0 }); }, [selectedId]);
  const [detail, setDetail] = useState<BrainNodeDetail | null>(null);
  const [kindFilter, setKindFilter] = useState<Set<string>>(new Set());
  const [showForgotten, setShowForgotten] = useState(true);
  const [query, setQuery] = useState('');
  const [probe, setProbe] = useState('');
  const [probeHits, setProbeHits] = useState<BrainRecallHit[] | null>(null);
  const [audit, setAudit] = useState<BrainAuditEntry[]>([]);
  /** A consolidation run for this mind, watched while it reads. */
  const [job, setJob] = useState<BrainJob | null>(null);
  const [detailError, setDetailError] = useState('');
  const [probeError, setProbeError] = useState('');
  const [auditError, setAuditError] = useState('');
  const [auditTry, setAuditTry] = useState(0);
  const tabsRef = useSlidingIndicator();

  const card = characters.find((c) => c.id === characterId);
  const chat = chats.find((c) => c.id === chatId);

  const load = useCallback(async () => {
    if (!chatId || !characterId) return;
    setLoading(true);
    setError('');
    try {
      const g = await api.brain.graph(chatId, characterId);
      setGraph(g);
      const l = await api.brain.limits({
        share: g.config.shareOfContext,
        reservedOutput: 1024,
        chatId,
        characterId,
      }).catch(() => null);
      setLimits(l);
    } catch (err: any) {
      setError(err?.message ?? 'Could not open this mind.');
    } finally {
      setLoading(false);
    }
  }, [chatId, characterId]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Pick up a run that is already going.
   *
   * Reading a long conversation is minutes of model calls, and the job lives on
   * the server — but the *bar* lived only in this component's state. Reloading
   * the page, or leaving and coming back, therefore showed a mind with no
   * memories, no progress, and every button live to start the same run again.
   */
  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    api.brain.activeJob(chatId)
      .then((j) => {
        // Only a run that involves this character belongs on this page.
        if (cancelled || !j) return;
        if (!characterId || j.members.some((m) => m.characterId === characterId)) setJob(j);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [chatId, characterId]);

  useEffect(() => {
    if ((tab !== 'log' && tab !== 'story') || !chatId || !characterId) return;
    setAuditError('');
    api.brain.audit(chatId, characterId).then(setAudit)
      .catch((err: any) => setAuditError(err?.message ?? 'Could not load the log.'));
  }, [tab, chatId, characterId, graph?.stats.updates, auditTry]);

  /** Follow a live run, then refresh the graph so the new memories appear. */
  useEffect(() => {
    // 'pending' is the local placeholder: the server has no such job to poll.
    if (!job || job.id === 'pending' || (job.status !== 'planning' && job.status !== 'running')) return;
    let cancelled = false;
    let misses = 0;
    const t = setInterval(async () => {
      try {
        const next = await api.brain.job(job.id);
        misses = 0;
        if (cancelled) return;
        setJob(next);
        if (next.status !== 'planning' && next.status !== 'running') void load();
      } catch {
        if (!cancelled && ++misses > 2) { setJob(null); void load(); }
      }
    }, 900);
    return () => { cancelled = true; clearInterval(t); };
  }, [job, load]);

  useEffect(() => {
    setDetailError('');
    if (!selectedId || !chatId || !characterId) { setDetail(null); return; }
    let cancelled = false;
    api.brain.node(chatId, characterId, selectedId)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err: any) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(err?.message ?? 'Could not load the full record.');
      });
    return () => { cancelled = true; };
  }, [selectedId, chatId, characterId]);

  function switchTab(next: Tab) {
    setTab(next);
    params.set('tab', next);
    setParams(params, { replace: true });
  }

  const filteredNodes = useMemo(() => {
    if (!graph) return [];
    const q = query.trim().toLowerCase();
    return graph.nodes.filter((n) => {
      if (kindFilter.size && !kindFilter.has(n.kind)) return false;
      if (!q) return true;
      return (
        n.gist.toLowerCase().includes(q)
        || n.tags.some((t) => t.includes(q))
        || n.actors.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [graph, kindFilter, query]);

  const highlightIds = useMemo(
    () => (probeHits ? probeHits.slice(0, 12).map((h) => h.id) : []),
    [probeHits],
  );

  /** A run is live while it is planning or reading — nothing else may start one. */
  const running = !!job && (job.status === 'planning' || job.status === 'running');

  /**
   * Reading is chunked, and a long conversation is many chunks — so this starts
   * a watched run rather than blocking on one request that may take minutes.
   */
  async function runUpdate(force = false) {
    if (!chatId || !characterId || running) return;
    setError('');
    /**
     * Show something *immediately*.
     *
     * Starting a run left every control exactly as it was until the first poll
     * came back, so the button stayed live (a second click started a second
     * run) and the empty state carried on saying "nothing has happened here
     * yet" — for minutes, while the mind was being read. A placeholder job puts
     * the bar on screen in the same frame as the click.
     */
    setJob({
      id: 'pending', chatId, kind: force ? 'reread' : 'update', status: 'planning',
      startedAt: Date.now(), chunks: 0, chunksDone: 0,
      members: [{
        characterId,
        name: card?.name ?? graph?.characterName ?? 'this mind',
        status: 'pending', chunks: 0, chunksDone: 0, messages: 0, messagesRead: 0, encoded: 0,
      }],
    });
    try {
      setJob(await api.brain.chatConsolidate(chatId, force, [characterId]));
    } catch (err: any) {
      setJob(null);
      setError(err?.message ?? 'Consolidation failed.');
    }
  }

  async function cancelRun() {
    if (!job) return;
    try {
      setJob(await api.brain.cancelJob(job.id));
    } catch {
      setJob(null);
    }
  }

  /** Re-derive the temperament anchor from the card, keeping earned drift. */
  async function rebuildBaseline() {
    if (!chatId || !characterId) return;
    setBusy('Reading the card…');
    try {
      await api.brain.init(chatId, characterId, true);
      await load();
    } catch (err: any) {
      setError(err?.message ?? 'Could not build the baseline.');
    } finally {
      setBusy('');
    }
  }

  /**
   * A setting that fails must say so.
   *
   * These used to be unhandled rejections: the request failed, the control
   * snapped back to its old value, and nothing anywhere explained why — which
   * is indistinguishable from the setting not working at all.
   */
  function patchConfig(patch: Record<string, unknown>) {
    setGraph((g) => g && ({ ...g, config: { ...g.config, ...patch } }));
    saveConfig(patch);
  }

  const saveConfig = useMergedSave<Record<string, unknown>>(async (patch) => {
    if (!chatId || !characterId) return;
    try {
      const next = await api.brain.config(chatId, characterId, patch);
      const l = await api.brain.limits({
        share: next.shareOfContext, reservedOutput: 1024, chatId, characterId,
      }).catch(() => null);
      setLimits(l);
    } catch (err: any) {
      setError(err?.message ?? 'Could not save that setting.');
      await load();
    }
  });

  async function patchNode(nodeId: string, patch: Record<string, unknown>) {
    if (!chatId || !characterId) return;
    try {
      await api.brain.patchNode(chatId, characterId, nodeId, patch);
      if (patch.delete) setSelectedId(null);
      await load();
    } catch (err: any) {
      setError(err?.message ?? 'Could not change that memory.');
    }
  }

  if (!chatId || !characterId) return <div className="mind-empty">No conversation selected.</div>;

  if (loading && !graph) {
    return (
      <div className="mind-empty">
        <GlobeLoader size={36} />
        <p className="t-caption">Opening the mind…</p>
      </div>
    );
  }

  if (!graph && error) {
    return (
      <div className="mind-empty m-fade" role="alert">
        <TriangleAlert size={28} strokeWidth={1.4} />
        <h2 className="t-label">This mind did not open</h2>
        <p className="t-caption">{error}</p>
        <div className="btn-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => nav(-1)}>Back</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void load()}>Retry</button>
        </div>
      </div>
    );
  }

  const shownCount = showForgotten ? filteredNodes.length : filteredNodes.filter((n) => n.status !== 'dormant').length;
  const isEmpty = !graph || (graph.nodes.length === 0 && !graph.learnedSkills?.length);
  const chatTitle = graph?.chatTitle || chat?.title || 'this conversation';
  const name = graph?.characterName ?? card?.name ?? characterId;
  /**
   * One label for "this mind is working", whatever the work is.
   *
   * A consolidation run left `busy` empty, so every control that keyed off it
   * stayed enabled and every "in progress" line stayed hidden while the mind
   * was being read. Folding the run in means one flag governs the whole page.
   */
  const busyLabel = busy || (running ? 'Reading the conversation…' : '');

  return (
    <div className="mind-page">
      <header className="mind-head">
        <button className="icon-btn mind-back" onClick={() => nav(-1)} title="Back"><ChevronLeft size={20} /></button>
        <Avatar src={card?.avatar} name={name} characterId={characterId} size={40} />
        <div className="mind-head-meta">
          <h1 className="mind-title">{name}</h1>
          <p className="t-caption mind-index-sub">
            <button className="mind-chatlink" onClick={() => nav(`/chat/${chatId}`)} title="Back to the conversation">
              <MessageSquare size={12} /> {chatTitle}
            </button>
            {/* One mind is one head in a scene — the way back to the rest of the cast. */}
            <button
              className="mind-chatlink"
              onClick={() => nav(`/mind/${encodeURIComponent(chatId)}`)}
              title="Everyone's memory in this conversation"
            >
              <Users size={12} /> Whole cast
            </button>
            <span className="mind-stats">
              {graph ? (
                <>
                  <b>{graph.nodes.length} memories</b>
                  <b>{graph.edges.length} connections</b>
                  <b>{graph.people.length} {graph.people.length === 1 ? 'person' : 'people'} known</b>
                </>
              ) : 'no memory yet'}
            </span>
          </p>
        </div>
        <span style={{ flex: 1 }} />
        {graph && <MoodPill mood={graph.mood} />}
        <div className="mind-tabs m-pill" ref={tabsRef}>
          {([
            ['network', 'Network', Network],
            ['life', 'Life', Users],
            ['psyche', 'Psyche', Brain],
            ['story', 'Story', Clock],
            ['learning', 'Learned skills', Activity],
            ['log', 'Log', ScrollText],
          ] as [Tab, string, typeof Brain][]).map(([id, label, Icon]) => (
            <button
              key={id}
              className={`chip${tab === id ? ' active' : ''}`}
              aria-pressed={tab === id}
              onClick={() => switchTab(id)}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      </header>

      <SoftReveal show={!!error}>
        <div className="mind-banner" role="alert">
          <TriangleAlert size={15} /> {error}
          <button className="btn btn-ghost btn-sm" onClick={() => setError('')}>Dismiss</button>
        </div>
      </SoftReveal>

      <SoftReveal show={!!job} className="mind-cast-progress">
        {job && (
          <BrainJobProgress job={job} onCancel={job.id === 'pending' ? undefined : cancelRun} onDismiss={() => setJob(null)} />
        )}
      </SoftReveal>

      {tab === 'life' && chatId && characterId && <LifePanel chatId={chatId} characterId={characterId} name={name} />}

      {isEmpty && tab !== 'learning' && tab !== 'life' && (
        <div className="mind-empty m-fade">
          <Brain size={32} strokeWidth={1.4} />
          {/* While a run is going this is not an empty mind, it is a mind mid-read. */}
          <h2 key={`h-${running}`} className="t-label m-fade">
            {running ? `Reading ${chatTitle}…` : 'Nothing has happened here yet'}
          </h2>
          <p key={`p-${running}`} className="t-caption m-fade" style={{ maxWidth: 480, textAlign: 'center' }}>
            {running ? (
              <>
                {name} is going through the conversation now. Memories appear here as each pass
                finishes — the progress above is real work already saved, so stopping keeps
                everything read so far.
              </>
            ) : (
              <>
                {name} has no memory of <b>{chatTitle}</b> so far. Memory forms in the background as
                you play — or build the baseline now and read the conversation from the start.
                {' '}Their memory of other conversations is separate and stays untouched.
              </>
            )}
          </p>
          <div className="btn-row">
            <button
              className="btn btn-primary btn-sm"
              disabled={!!busyLabel}
              onClick={rebuildBaseline}
            >
              <IconAi size={14} /> Build baseline from card
            </button>
            <button className="btn btn-secondary btn-sm" disabled={!!busyLabel} onClick={() => runUpdate(true)}>
              <Activity size={14} /> Read this conversation
            </button>
          </div>
          {busyLabel && <p className="t-caption"><GlobeLoader size={13} label={busyLabel} /></p>}
        </div>
      )}

      {graph && !isEmpty && tab === 'network' && (
        <div className="mind-network m-fade" ref={networkRef}>
          <aside className="mind-side">
            <section className="mind-block">
              <p className="field-label">Search memory</p>
              <div className="mind-search">
                <Search size={14} />
                <input
                  className="input"
                  placeholder="text, person, tag…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </section>

            <section className="mind-block">
              <p className="field-label">Kinds</p>
              <div className="mind-chips">
                {Object.entries(KIND_LABEL).map(([kind, label]) => {
                  const n = graph.nodes.filter((x) => x.kind === kind).length;
                  if (!n) return null;
                  const on = kindFilter.has(kind);
                  return (
                    <button
                      key={kind}
                      className={`chip${on ? ' active' : ''}`}
                      onClick={() => {
                        const next = new Set(kindFilter);
                        if (on) next.delete(kind); else next.add(kind);
                        setKindFilter(next);
                      }}
                    >
                      {label} <span className="mind-count">{n}</span>
                    </button>
                  );
                })}
              </div>
              <label className="mind-toggle">
                <input
                  type="checkbox"
                  checked={showForgotten}
                  onChange={(e) => setShowForgotten(e.target.checked)}
                />
                <span>Show what has slipped away</span>
              </label>
            </section>

            <section className="mind-block">
              <p className="field-label">Probe recall</p>
              <p className="t-caption" style={{ marginBottom: 6 }}>
                Ask what this cue would bring to mind. Inspecting never changes the memory.
              </p>
              <textarea
                className="textarea"
                rows={2}
                aria-label="Recall cue"
                placeholder="e.g. the night at the docks"
                value={probe}
                onChange={(e) => setProbe(e.target.value)}
              />
              <div className="btn-row" style={{ marginTop: 6 }}>
                <AsyncButton
                  className="btn btn-secondary btn-sm"
                  disabled={!probe.trim()}
                  busyLabel="Recalling…"
                  onClick={async () => {
                    setProbeError('');
                    try {
                      const res = await api.brain.recall(chatId, characterId, { text: probe });
                      setProbeHits(res.hits);
                    } catch (err: any) {
                      setProbeError(err?.message ?? 'Recall failed.');
                    }
                  }}
                >
                  Recall
                </AsyncButton>
                {probeHits && (
                  <button className="btn btn-ghost btn-sm" onClick={() => setProbeHits(null)}>Clear</button>
                )}
              </div>
              <SoftReveal show={!!probeError}>
                <p className="t-caption page-field-error" role="alert">{probeError}</p>
              </SoftReveal>
              <SoftReveal show={!!probeHits}>
              {probeHits && (
                <div className="mind-probe-list">
                  {probeHits.length === 0 && <p className="t-caption">Nothing comes to mind.</p>}
                  {probeHits.slice(0, 10).map((h) => (
                    <button key={h.id} className="mind-probe-row" onClick={() => setSelectedId(h.id)}>
                      <span className="mind-probe-act">{h.activation.toFixed(2)}</span>
                      <span className="mind-probe-gist">{h.gist}</span>
                      {h.intrusion && <span className="mind-tag mind-tag-danger">intrusive</span>}
                    </button>
                  ))}
                </div>
              )}
              </SoftReveal>
            </section>
          </aside>

          <div className="mind-canvas-wrap">
            <div className="mind-canvas-bar">
              <div className="mind-chips">
                <button className={`chip${mode === '3d' ? ' active' : ''}`} aria-pressed={mode === '3d'} onClick={() => setMode('3d')}>3D</button>
                <button className={`chip${mode === '2d' ? ' active' : ''}`} aria-pressed={mode === '2d'} onClick={() => setMode('2d')}>2D</button>
              </div>
              <span style={{ flex: 1 }} />
              <span className="t-caption">{shownCount} of {graph.nodes.length} shown</span>
            </div>
            {!shownCount && graph.nodes.length > 0 && (
              <div className="mind-nomatch m-fade">
                <p className="t-caption">Nothing matches these filters.</p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => { setQuery(''); setKindFilter(new Set()); setShowForgotten(true); }}
                >
                  Reset filters
                </button>
              </div>
            )}
            <MemoryGraph
              nodes={filteredNodes}
              edges={graph.edges}
              mode={mode}
              selectedId={selectedId}
              highlightIds={highlightIds}
              onSelect={setSelectedId}
              showForgotten={showForgotten}
            />
            <div className="mind-canvas-foot">
              <ul className="mind-legend">
                <li><span className="dot" style={{ background: 'hsl(38 60% 50%)' }} /> good feeling</li>
                <li><span className="dot" style={{ background: 'hsl(352 70% 50%)' }} /> painful</li>
                <li><span className="dot dot-ring" /> ring = arousal</li>
                <li><span className="dot dot-halo" /> halo = permanent</li>
                <li><span className="dot dot-pulse" /> pulsing = intrusive</li>
                <li><span className="dot dot-ghost" /> faint = forgotten</li>
              </ul>
              <div className="mind-legend-edges">
                {Object.entries(MEMORY_EDGE_COLORS).slice(0, 8).map(([kind, color]) => (
                  <span key={kind} className="mind-edge-key">
                    <i style={{ background: color }} /> {kind.replace(/_/g, ' ')}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <aside className="mind-inspector">
            <div key={selectedId ?? 'overview'} className="mind-inspector-body m-fade">
            {!selectedId && (
              <div className="mind-inspector-empty">
                <p className="t-caption">
                  Click any memory to open it — its full record, why it is (or is not) available right now,
                  and everything it is wired to.
                </p>
                <CadencePanel graph={graph} onChange={patchConfig} busy={busyLabel} onUpdate={runUpdate} />
                <BudgetPanel graph={graph} limits={limits} onChange={patchConfig} />
              </div>
            )}
            {selectedId && (
              <NodeInspector
                node={graph.nodes.find((n) => n.id === selectedId)}
                detail={(detail?.node as { id?: string } | undefined)?.id === selectedId ? detail : null}
                detailError={detailError}
                onSelect={setSelectedId}
                onPatch={patchNode}
                onClose={() => setSelectedId(null)}
              />
            )}
            </div>
          </aside>
        </div>
      )}

      {graph && !isEmpty && tab === 'psyche' && (
        <PsycheView
          graph={graph}
          limits={limits}
          onChange={patchConfig}
          busy={busyLabel}
          onUpdate={runUpdate}
          onRebuildBaseline={rebuildBaseline}
          onWipe={async () => {
            const ok = await confirm({
              title: `Erase what ${name} remembers of “${chatTitle}”?`,
              body: 'Their memory of other conversations is not affected. This cannot be undone.',
              confirmLabel: 'Erase memories',
              danger: true,
            });
            if (!ok) return;
            setBusy('Erasing memories…');
            try {
              await api.brain.wipe(chatId, characterId);
              setSelectedId(null);
              setProbeHits(null);
              await load();
            } catch (err: any) {
              setError(err?.message ?? 'Could not erase this mind.');
            } finally {
              setBusy('');
            }
          }}
        />
      )}

      {graph && !isEmpty && tab === 'story' && (
        <StoryView
          graph={graph}
          idle={audit.filter((e) => e.kind === 'mentation')}
          onSelect={(id) => { setSelectedId(id); switchTab('network'); }}
        />
      )}

      {graph && tab === 'learning' && <LearnedSkillsPanel techniques={graph.learnedSkills ?? []}
        characterName={name} onMute={async (id, muted) => {
          if (!chatId || !characterId) return;
          await api.brain.muteTechnique(chatId, characterId, id, muted);
          await load();
        }} />}
      {graph && !isEmpty && tab === 'log' && (
        <LogView entries={audit} error={auditError} onRetry={() => setAuditTry((n) => n + 1)} />
      )}
    </div>
  );
}

/** `/mind` — every conversation, and whose minds live inside it. */
export function MindIndex() {
  const { characters, chats, groups } = useApp();
  const nav = useNavigate();
  const [summaries, setSummaries] = useState<BrainSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    return api.brain.list()
      .then(setSummaries)
      .catch((err: any) => setError(err?.message ?? 'Could not load the minds.'))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const byChat = useMemo(() => {
    const map = new Map<string, Map<string, BrainSummary>>();
    for (const s of summaries) {
      const inner = map.get(s.chatId) ?? new Map<string, BrainSummary>();
      inner.set(s.characterId, s);
      map.set(s.chatId, inner);
    }
    return map;
  }, [summaries]);

  const rows = useMemo(() => {
    return chats.map((chat) => {
      const memberIds = chat.groupId
        ? groups.find((g) => g.id === chat.groupId)?.members ?? []
        : chat.characterId ? [chat.characterId] : [];
      const cast = memberIds
        .map((id) => characters.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => !!c);
      return { chat, cast, brains: byChat.get(chat.id) ?? new Map<string, BrainSummary>() };
    }).filter((r) => r.cast.length);
  }, [chats, groups, characters, byChat]);

  return (
    <div className="mind-index">
      <header className="mind-index-head">
        <h1 className="mind-title"><Brain size={22} strokeWidth={1.6} /> Minds</h1>
        <p className="t-caption">
          Each character builds a real memory inside <b>each conversation</b> — events, feelings, beliefs,
          and how those change who they are. The same character in another chat is a different person
          who has not lived through this one. Open a mind to see the network, or to tune how it
          remembers and forgets.
        </p>
      </header>

      <SoftReveal show={loading}>
        <p className="t-caption"><GlobeLoader size={13} label="Looking…" /></p>
      </SoftReveal>
      <SoftReveal show={!!error}>
        <div className="page-error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>Retry</button>
        </div>
      </SoftReveal>
      {!loading && !error && !rows.length && (
        <p className="t-caption">No conversations yet — start a chat and memory begins forming on its own.</p>
      )}

      <div className="mind-index-grid">
        {rows.map(({ chat, cast, brains }) => (
          <section key={chat.id} className="mind-index-card">
            <header className="mind-index-card-head">
              <div>
                <h2 title={chat.title}>{chat.title}</h2>
                <p className="t-caption">
                  {chat.groupId ? `Group of ${cast.length}` : 'Solo'} · {new Date(chat.updatedAt).toLocaleDateString()}
                </p>
              </div>
              {/* The cast's memory as a whole — settings for everyone in the scene. */}
              <button
                className="mind-chatlink"
                onClick={() => nav(`/mind/${encodeURIComponent(chat.id)}`)}
                title="Everyone's memory in this conversation, and its settings"
              >
                <Users size={12} /> Whole cast
              </button>
            </header>
            <div className="mind-index-faces">
              {cast.map((c) => {
                const s = brains.get(c.id);
                return (
                  <button
                    key={c.id}
                    className="mind-index-face"
                    onClick={() => nav(`/mind/${encodeURIComponent(chat.id)}/${encodeURIComponent(c.id)}`)}
                    title={`Open ${c.name}'s mind for “${chat.title}”`}
                  >
                    <Avatar src={c.avatar} name={c.name} characterId={c.id} size={34} interactive={false} />
                    <span className="mind-index-face-meta">
                      <b>{c.name}</b>
                      {/* Unknown while loading or after a failure — never "no memory". */}
                      <span>{s ? `${s.counts.total} memories · ${s.mood.label}` : loading || error ? '—' : 'No memory yet'}</span>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------- pieces ----------

function MoodPill({ mood }: { mood: BrainGraph['mood'] }) {
  const hue = mood.valence < 0 ? 352 : 90;
  return (
    <span
      className="mind-mood"
      title={`valence ${mood.valence.toFixed(2)} · arousal ${mood.arousal.toFixed(2)} · dominance ${mood.dominance.toFixed(2)}`}
    >
      <i style={{ background: `hsl(${hue} ${(20 + Math.abs(mood.valence) * 55).toFixed(0)}% 50%)` }} />
      {mood.label}
    </span>
  );
}

function NodeInspector({
  node, detail, detailError, onSelect, onPatch, onClose,
}: {
  node?: BrainGraphNode;
  detail: BrainNodeDetail | null;
  detailError: string;
  onSelect: (id: string) => void;
  onPatch: (id: string, patch: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  if (!node) {
    return (
      <div className="mind-node page-missing">
        <p className="t-caption">That memory is gone.</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Back to the overview</button>
      </div>
    );
  }
  const raw = detail?.node as Record<string, any> | undefined;

  return (
    <div className="mind-node">
      <div className="mind-node-head">
        <span className={`mind-tag mind-tag-${node.kind}`}>{KIND_LABEL[node.kind] ?? node.kind}</span>
        {node.intrusive && <span className="mind-tag mind-tag-danger">intrusive</span>}
        {node.pinned && <span className="mind-tag"><Pin size={11} /> pinned</span>}
        {node.drifted && <span className="mind-tag mind-tag-drift">drifted</span>}
        {node.primed && <span className="mind-tag">primed</span>}
        {node.fatigued && <span className="mind-tag">worn</span>}
        {node.settling && (
          <span className="mind-tag" title="Too recent to have consolidated — it has not sunk in yet">
            settling
          </span>
        )}
        {node.blurred && (
          <span className="mind-tag" title="Near-identical memories are blurring into this one, so it is hard to single out">
            blurred
          </span>
        )}
        <span className={`mind-tag mind-tag-${node.status}`}>{node.status}</span>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" onClick={onClose} title="Close">×</button>
      </div>

      <p className="mind-node-gist">{node.gist}</p>
      {!detail && (
        <p className={`t-caption${detailError ? ' page-field-error' : ' mind-reading'}`} role="status">
          {detailError || 'Reading the full record…'}
        </p>
      )}
      {raw?.verbatim && <blockquote className="mind-node-quote">“{String(raw.verbatim)}”</blockquote>}
      {raw?.detail && <p className="mind-node-detail">{String(raw.detail)}</p>}

      <div className="mind-meters">
        <Meter label="Availability" value={node.probability} hint="Chance this comes to mind with an ordinary cue right now" />
        <Meter label="Vividness" value={node.vividness} hint="How richly it is re-experienced" />
        <Meter label="Conviction" value={node.confidence} hint="How sure they are it happened this way" />
        <Meter label="Accuracy" value={node.fidelity} hint="How close it still is to what actually happened" tone={node.confidence - node.fidelity > 0.3 ? 'warn' : undefined} />
        <Meter label="Context binding" value={node.contextBinding} hint="How firmly tied to a time and place — low means it can intrude" />
      </div>

      {node.confidence - node.fidelity > 0.3 && (
        <p className="mind-note">
          They are certain of this, but it has drifted from what happened. That gap is normal — it is
          what makes vivid memories feel unimpeachable while quietly rewriting themselves.
        </p>
      )}

      {(() => {
        const distortions = (raw?.distortions as { at: number; kind: string; note: string }[] | undefined) ?? [];
        if (!distortions.length) return null;
        return (
          <section className="mind-block">
            <p className="field-label">How it has drifted</p>
            <p className="t-caption" style={{ marginBottom: 6 }}>
              The memory is now this version. They do not know it moved.
            </p>
            <ul className="mind-drift-list">
              {distortions.slice().reverse().map((d, i) => (
                <li key={`${d.at}-${i}`}>
                  <span className="mind-tag">{d.kind}</span>
                  <span>{d.note}</span>
                </li>
              ))}
            </ul>
          </section>
        );
      })()}

      {(detail?.forecast || node.forecast) && (
        <p className="mind-forecast">{detail?.forecast?.label ?? node.forecast}</p>
      )}

      {detail?.warrant && (
        <section className="mind-block">
          <p className="field-label">Why they hold this</p>
          <p className="t-caption">{detail.warrant}</p>
        </section>
      )}

      {raw?.synapse && typeof raw.synapse === 'object' && (
        <section className="mind-block">
          <p className="field-label">Synapse</p>
          <div className="mind-meters">
            <Meter
              label="Primed"
              value={Number((raw.synapse as { facilitation?: number }).facilitation ?? 0)}
              hint="How warmed-up this trace is from recent use"
            />
            <Meter
              label="Left in it"
              value={Number((raw.synapse as { resources?: number }).resources ?? 1)}
              hint="How much is left before repetition wears it out"
            />
            <Meter
              label="Stability"
              value={Math.min(1, Number((raw.synapse as { stability?: number }).stability ?? 1) / 12)}
              hint="How structurally durable it has become from rehearsal"
            />
            <Meter
              label="Interference"
              value={Number((raw.synapse as { noise?: number }).noise ?? 0)}
              hint="Accumulated distortion — this is what drives confident errors"
              tone={Number((raw.synapse as { noise?: number }).noise ?? 0) > 0.35 ? 'warn' : undefined}
            />
          </div>
        </section>
      )}

      <dl className="mind-facts">
        <div><dt>Felt as</dt><dd>{node.emotion} ({node.valence >= 0 ? '+' : ''}{node.valence.toFixed(2)} valence, {node.arousal.toFixed(2)} arousal)</dd></div>
        <div><dt>Strength</dt><dd>{node.strength.toFixed(3)} (base-level activation)</dd></div>
        <div><dt>Encountered</dt><dd>{node.useCount}×</dd></div>
        <div><dt>Formed</dt><dd>{new Date(node.encodedAt).toLocaleString()}</dd></div>
        {node.perceivedAt && Math.abs(node.perceivedAt - node.encodedAt) > 36e5 && (
          <div>
            <dt>Feels like</dt>
            <dd>{new Date(node.perceivedAt).toLocaleString()} — the date has drifted</dd>
          </div>
        )}
        {node.lastRetrievedAt && <div><dt>Last recalled</dt><dd>{new Date(node.lastRetrievedAt).toLocaleString()}</dd></div>}
        {node.actors.length > 0 && <div><dt>Who</dt><dd>{node.actors.join(', ')}</dd></div>}
        {node.place && <div><dt>Where</dt><dd>{node.place}</dd></div>}
        {node.tags.length > 0 && <div><dt>Cues</dt><dd>{node.tags.join(' · ')}</dd></div>}
      </dl>

      {detail && detail.neighbors.length > 0 && (
        <section className="mind-block">
          <p className="field-label">Wired to</p>
          <div className="mind-neighbors">
            {detail.neighbors.map((nb) => (
              <button key={nb.id} className="mind-neighbor" onClick={() => onSelect(nb.id)}>
                <i style={{ background: MEMORY_EDGE_COLORS[nb.edge] ?? '#6b7686' }} />
                <span className="mind-neighbor-kind">{nb.edge.replace(/_/g, ' ')}</span>
                <span className="mind-neighbor-gist">{nb.gist}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="btn-row mind-node-actions">
        <button className="btn btn-secondary btn-sm" onClick={() => onPatch(node.id, { pinned: !node.pinned })}>
          <Pin size={13} /> {node.pinned ? 'Unpin' : 'Pin forever'}
        </button>
        {node.status !== 'dormant' ? (
          <button className="btn btn-ghost btn-sm" onClick={() => onPatch(node.id, { forget: true })}>
            Let it fade
          </button>
        ) : (
          <button className="btn btn-ghost btn-sm" onClick={() => onPatch(node.id, { restore: true })}>
            <RotateCcw size={13} /> Bring it back
          </button>
        )}
        <button
          className="btn btn-ghost btn-sm mind-danger"
          onClick={async () => {
            const ok = await confirm({
              title: 'Erase this memory permanently?',
              body: 'This cannot be undone.',
              confirmLabel: 'Erase',
              danger: true,
            });
            if (ok) onPatch(node.id, { delete: true });
          }}
        >
          <Trash2 size={13} /> Erase
        </button>
      </div>
    </div>
  );
}

function Meter({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: 'warn' }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="mind-meter" title={hint}>
      <div className="mind-meter-top">
        <span>{label}</span>
        <span className={tone === 'warn' ? 'mind-warn' : undefined}>{pct}%</span>
      </div>
      <div className="mind-meter-track"><i style={{ width: `${pct}%` }} data-tone={tone} /></div>
    </div>
  );
}

function BudgetPanel({
  graph, limits, onChange,
}: {
  graph: BrainGraph;
  limits: ModelLimits | null;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const maxShare = limits?.maxShare ?? 1 / 3;
  const share = graph.config.shareOfContext;
  const plan = limits?.plan;
  const lastRequest = limits?.lastRequest;

  return (
    <section className="mind-block mind-budget">
      <p className="field-label"><Gauge size={13} /> Context budget</p>
      {limits ? (
        <>
          <p className="t-caption">
            {limits.model} · {limits.contextTokens.toLocaleString()} token window
            <span className="mind-src"> ({limits.source})</span>
          </p>
          {plan && (
            <div className="mind-budget-bar" title="Memory ceiling estimate before fixed instructions, skills, and recent conversation are priced">
              <i className="seg seg-brain" style={{ width: `${(plan.brainBudget / plan.usable) * 100}%` }} />
              <i className="seg seg-history" style={{ width: `${(plan.historyBudget / plan.usable) * 100}%` }} />
            </div>
          )}
          {plan && (
            <p className="t-caption">
              Estimated memory {plan.brainBudget.toLocaleString()} | unallocated {plan.historyBudget.toLocaleString()} |
              ceiling {plan.brainCap.toLocaleString()}
              {plan.saturated ? ' - prompt allowance reached; source history remains available for continuity' : ''}
            </p>
          )}
        </>
      ) : (
        <p className="t-caption">Model window unknown — using a conservative default.</p>
      )}

      <p className="t-caption">These are ceilings, not the last prompt allocation. Recent complete messages and scene evidence are protected before optional memory and skills.</p>
      {lastRequest && <p className="t-caption">Last assembled request ({new Date(lastRequest.at).toLocaleTimeString()}): {lastRequest.context.includedMessageIds.length} complete messages | memory {(lastRequest.context.sections.brain ?? 0).toLocaleString()} | skills {(lastRequest.context.sections.skills ?? 0).toLocaleString()} | input {lastRequest.context.totalTokens.toLocaleString()} / {lastRequest.context.inputBudget.toLocaleString()} estimated tokens. See the chat Inspector for omissions.</p>}
      <ShareControl value={share} max={maxShare} onChange={(n) => onChange({ shareOfContext: n })} />
      <p className="t-caption">
        Memory can never take more than a third of the window — the rest is always the conversation.
        Change model and this refits automatically.
      </p>
    </section>
  );
}

/**
 * How often this mind consolidates, shown right beside the network so the
 * answer to "why is nothing appearing?" is one glance away.
 */
function CadencePanel({
  graph, onChange, busy, onUpdate,
}: {
  graph: BrainGraph;
  onChange: (patch: Record<string, unknown>) => void;
  busy: string;
  onUpdate: (force?: boolean) => void;
}) {
  const every = graph.config.updateEveryMessages;
  const seen = Object.values(graph.stats.cursor ?? {}).reduce((a, b) => Math.max(a, b), 0);

  return (
    <section className="mind-block">
      <p className="field-label"><Activity size={13} /> How often memory forms</p>
      <PaceControl value={every} onChange={(n) => onChange({ updateEveryMessages: n })} />
      <p className="t-caption">
        {graph.config.autoUpdate
          ? `A pass runs in the background every ${every} new ${every === 1 ? 'message' : 'messages'}.`
          : 'Background passes are off — memory only forms when you run one.'}
        {' '}Last pass read up to message {seen}.
      </p>
      <div className="btn-row">
        <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => onUpdate(false)}>
          {busy ? <><GlobeLoader size={13} /> {busy}</> : 'Consolidate now'}
        </button>
        <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => onUpdate(true)} title="Read this conversation again from the very start, in chunks">
          Re-read all
        </button>
      </div>
      <p className="t-caption">
        A long conversation is read in several passes — the progress bar at the top shows how far
        it has got, and stopping keeps everything read so far.
      </p>
      <p className="t-caption">
        Only {graph.nodes.length} memories after a long scene? Open the <b>Log</b> tab — each pass
        records how many events were proposed and how many were too forgettable to keep.
      </p>
    </section>
  );
}

/**
 * State of mind — the psyche layer made legible.
 *
 * Two rules, both borrowed from the prompt composer: describe *behaviour* rather
 * than diagnosis, and stay quiet when nothing is off baseline. A settled
 * character shows a single line; a character who has been through something
 * shows why, and what it is doing to them. The gauges live in the vitals strip
 * above; this card is the reading of them.
 */
function ConditionPanel({ graph }: { graph: BrainGraph }) {
  return (
    <section className="panel mind-panel dash-state" tabIndex={0} aria-label="State of mind">
      <h2 className="t-label">State of mind</h2>

      {graph.condition.length > 0 ? (
        <ul className="mind-condition">
          {graph.condition.map((line) => <li key={line}>{line}</li>)}
        </ul>
      ) : (
        <p className="t-caption psyche-prose">Nothing that would show. They are, as far as any of this goes, all right.</p>
      )}

      {graph.copingStyle && graph.copingStyle !== 'not enough history to say' && (
        <p className="t-caption psyche-prose">Under pressure they default to <b>{graph.copingStyle}</b>.</p>
      )}

      {graph.identity.selfConcept && (
        <>
          <h3 className="sec-h" style={{ marginTop: 6 }}>Who they take themselves to be</h3>
          <p className="t-caption psyche-prose">{graph.identity.selfConcept}.</p>
        </>
      )}
      {graph.identity.lifeStory && graph.identity.arcs.length >= 2 && (
        <p className="t-caption psyche-prose">They tell it as <b>{graph.identity.lifeStory}</b>.</p>
      )}

      {graph.traumaStatus.length > 0 && (
        <>
          <h3 className="sec-h" style={{ marginTop: 6 }}>What is still open</h3>
          <table className="viz-table viz-trauma">
            <thead>
              <tr><th>Memory</th><th>Pathway</th><th className="num">Surfaced</th><th>Faced · pushed away</th></tr>
            </thead>
            <tbody>
              {graph.traumaStatus.map((t) => {
                const total = Math.max(1, t.faced + t.pushedAway);
                return (
                  <tr key={t.nodeId}>
                    <td>
                      <b className="viz-trauma-gist" title={t.gist}>{t.gist}</b>
                      <em className="t-caption">{t.status}</em>
                    </td>
                    <td><span className={`mind-tag is-${t.pathway}`}>{t.pathway}</span></td>
                    <td className="num">{t.intrusions}×</td>
                    <td>
                      <span className="viz-split" title={`faced ${t.faced} · pushed away ${t.pushedAway}`}>
                        <span className="viz-split-bar">
                          <i className="is-faced" style={{ width: `${(t.faced / total) * 100}%` }} />
                          <i className="is-pushed" style={{ width: `${(t.pushedAway / total) * 100}%` }} />
                        </span>
                        <span className="num">{t.faced} · {t.pushedAway}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="t-caption psyche-prose">
            Facing it in safety integrates it; pushing it away makes it arrive harder next time.
            Neither outcome is set — it depends on what the story lets them do.
          </p>
        </>
      )}
    </section>
  );
}

export function PsycheView({
  graph, limits, onChange, busy, onUpdate, onWipe, onRebuildBaseline,
}: {
  graph: BrainGraph;
  limits: ModelLimits | null;
  onChange: (patch: Record<string, unknown>) => void;
  busy: string;
  onUpdate: (force?: boolean) => void;
  onWipe: () => void;
  onRebuildBaseline: () => void;
}) {
  const p = graph.psyche;
  const traits: TraitRow[] = Object.keys(TRAIT_LABEL).map((axis) => ({
    axis, lo: TRAIT_LABEL[axis][0], hi: TRAIT_LABEL[axis][1],
    now: graph.traits[axis] ?? 0, base: graph.disposition[axis] ?? 0,
  }));
  const hasWant = !!(graph.intention || graph.steer || graph.forecast || graph.lastSurprise
    || (graph.working && graph.working.length > 0));
  const relationshipNotes = graph.bonds.filter((b) => b.ruptures > 0 || b.transferredFrom).slice(0, 6);

  return (
    <div className="mind-psyche m-fade">
      <div className="mind-dash">
        {p ? (
          <VitalsStrip
            lead={<MoodTile mood={graph.mood} />}
            vitals={[
              { label: 'Carrying', value: p.load.level, invert: true, hint: 'Allostatic load — accumulated cost of everything so far' },
              { label: 'Body', value: 1 - (p.body.sleepDebt * 0.4 + p.body.pain * 0.4 + (1 - p.body.energy) * 0.2), hint: 'What they physically have left to meet things with' },
              { label: 'Safety', value: p.body.safety, hint: 'Recovery is gated on this — an unsafe character never comes down' },
              { label: 'Can name feelings', value: p.dynamics.granularity, hint: 'Emotional granularity. Low means they feel "bad" rather than "ashamed"' },
              { label: 'Defences', value: p.defenseMaturity, hint: 'How grown-up their coping is. Regresses under load, matures with use' },
              ...(p.condition.growth.severity > 0.05
                ? [{ label: 'Growth', value: p.condition.growth.severity, neutral: true, hint: 'Post-traumatic growth — earned, not given' }] : []),
            ]}
          />
        ) : (
          <section className="panel mind-panel dash-wide" aria-label="State of mind">
            <h2 className="t-label">State of mind</h2>
            <p className="t-caption">
              Nothing yet — this mind was created before the psyche layer existed. It starts
              living through what happens on the next consolidation pass.
            </p>
          </section>
        )}

        <section className="panel mind-panel dash-temperament" tabIndex={0} aria-label="Temperament">
          <h2 className="t-label">Temperament</h2>
          {graph.dispositionSource !== 'model' && (
            <div className="mind-repair">
              <TriangleAlert size={15} />
              <div>
                <b>
                  {graph.dispositionSource === 'none'
                    ? 'No baseline yet — every axis is sitting at dead zero.'
                    : 'Baseline came from card keywords only.'}
                </b>
                <p className="t-caption">
                  {graph.dispositionSource === 'none'
                    ? 'This character has no temperament to feel or drift from, so appraisal falls back to neutral. Build it from the card to fix this.'
                    : 'The utility model was unreachable when this mind was created, so only the keyword reader ran. Rebuild for a proper read of the card.'}
                </p>
                <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={onRebuildBaseline}>
                  <IconAi size={13} /> Build baseline from card
                </button>
              </div>
            </div>
          )}
          <p className="t-caption">
            The gray shape is who they were when this conversation began (read from the card); the bright one
            is who they are now. What happens here moves them — never past their own limits, and deliberately
            slowly: expect hundredths per pass, not visible lurches.
          </p>
          <div className="dash-temperament-body">
            <TemperamentRadar traits={traits} />
            <TraitTable traits={traits} />
          </div>
        </section>

        <div className="dash-row">
        {p && <ConditionPanel graph={graph} />}

        {hasWant && (
          <section className="panel mind-panel" tabIndex={0} aria-label="What they want in this scene">
            <h2 className="t-label">What they want in this scene</h2>
            {graph.intention ? (
              <div className="mind-intention">
                <div className="mind-intention-head">
                  <span className={`mind-tag mind-tag-${graph.intention.kind}`}>{graph.intention.kind}</span>
                  {graph.intention.target && <span className="t-caption">→ {graph.intention.target}</span>}
                  <span className="t-caption">{graph.intention.ttl} turn{graph.intention.ttl === 1 ? '' : 's'} left</span>
                </div>
                <p className="mind-intention-text">{graph.intention.text}</p>
                <p className="t-caption">{graph.intention.rationale}</p>
                <div className="dash-progress" title="Progress, read off what happened — they do not get to declare this themselves">
                  <span className="t-caption">Setback</span>
                  <PolarityBar value={graph.intention.progress} label="Progress" />
                  <span className="t-caption">Headway</span>
                </div>
              </div>
            ) : (
              <p className="t-caption">No particular objective right now.</p>
            )}
            {graph.forecast && (
              <div className="dash-forecast">
                <div className="dash-stat">
                  <span className="dash-stat-value">{Math.round(graph.forecast.confidence * 100)}<small>%</small></span>
                  <span className="dash-stat-label">sure of their call</span>
                </div>
                {typeof graph.forecastAccuracy === 'number' && (
                  <div className="dash-stat">
                    <span className="dash-stat-value">{Math.round(graph.forecastAccuracy * 100)}<small>%</small></span>
                    <span className="dash-stat-label">right, over {graph.forecastsTested} tested</span>
                  </div>
                )}
                <p className="t-caption">
                  <b>What they are counting on:</b>{' '}
                  {graph.forecast.target
                    ? <>they expect <b>{graph.forecast.target}</b> to {graph.forecast.stance >= 0 ? 'be on their side' : 'act against them'}.</>
                    : <>they expect their objective to {graph.forecast.progress >= 0 ? 'advance' : 'stall'}.</>}
                  {' '}This is a real prediction: the next consolidation scores it, and being wrong is what makes
                  something worth remembering.
                </p>
              </div>
            )}
            {graph.lastSurprise && <p className="t-caption mind-steer">Wrong-footed: {graph.lastSurprise.note}</p>}
            {graph.steer && (
              <p className="t-caption mind-steer">
                Steered: {graph.steer.text}
                {graph.steer.prefer ? ` · leaning ${graph.steer.prefer}` : ''}
                {' '}({graph.steer.ttl} turn{graph.steer.ttl === 1 ? '' : 's'} left)
              </p>
            )}
            {graph.working && graph.working.length > 0 && (
              <>
                <p className="field-label" style={{ marginTop: 6 }}>Holding in mind</p>
                <ul className="mind-bullets">
                  {graph.working.map((s) => <li key={s.id}>{s.gist}</li>)}
                </ul>
              </>
            )}
          </section>
        )}

        <section className="panel mind-panel" tabIndex={0} aria-label="Working self">
          <h2 className="t-label">Working self</h2>
          <p className="t-caption">Active goals gate what they notice and what comes back to them.</p>
          {graph.workingSelf.goals.filter((g) => g.status === 'active').length === 0 && (
            <p className="t-caption">No active goals recorded yet.</p>
          )}
          <GoalBars goals={graph.workingSelf.goals} />
          {graph.workingSelf.selfImages.length > 0 && (
            <>
              <p className="field-label" style={{ marginTop: 6 }}>Self-image</p>
              <ul className="mind-bullets">
                {graph.workingSelf.selfImages.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </>
          )}
          {graph.workingSelf.concerns.length > 0 && (
            <>
              <p className="field-label" style={{ marginTop: 6 }}>Always on their mind</p>
              <div className="mind-chips">{graph.workingSelf.concerns.map((c) => <span key={c} className="chip chip-static">{c}</span>)}</div>
            </>
          )}
        </section>
        </div>

        <section className="panel mind-panel dash-wide" tabIndex={0} aria-label="People">
          <h2 className="t-label"><Users size={14} /> People <span className="t-caption">· {graph.people.length} known</span></h2>
          <PeopleMatrix people={graph.people} bonds={graph.bonds} />
          {relationshipNotes.length > 0 && (
            <>
              <h3 className="sec-h" style={{ marginTop: 6 }}>Where the relationships stand</h3>
              <ul className="mind-condition dash-notes">
                {relationshipNotes.map((b) => <li key={b.key}>{b.description}</li>)}
              </ul>
            </>
          )}
        </section>

        <section className="set-card" aria-label="How memory behaves">
          <header className="set-card-head">
            <h2>How memory behaves</h2>
            <p>These settings apply to this character in this conversation only.</p>
          </header>
          <SettingRow
            label="How often memory forms"
            hint="Memory forms offline, in batches, like sleep. Lower is more responsive and costs more model calls."
          >
            <PaceControl value={graph.config.updateEveryMessages} onChange={(n) => onChange({ updateEveryMessages: n })} />
          </SettingRow>
          <SettingRow label="Share of the model’s context" hint={<BudgetNote limits={limits} />}>
            <ShareControl value={graph.config.shareOfContext} max={limits?.maxShare ?? 1 / 3} onChange={(n) => onChange({ shareOfContext: n })} />
          </SettingRow>
          {([
            ['enabled', 'Memory active', 'Off: this character behaves in this chat as they did before they had a mind.'],
            ['autoUpdate', 'Consolidate automatically', 'Run a pass in the background as this conversation grows.'],
            ['traumaEnabled', 'Allow trauma encoding', 'Extreme, uncontrollable events form a separate sensory trace that resists forgetting.'],
            ['intrusionsEnabled', 'Allow intrusions', 'Traumatic traces can surface unbidden when something in the scene matches them.'],
          ] as [keyof BrainGraph['config'], string, string][]).map(([key, label, hint]) => (
            <ToggleRow key={String(key)} label={label} hint={hint} checked={Boolean(graph.config[key])} onChange={(on) => onChange({ [key]: on })} />
          ))}
          <SettingRow
            label="Run a pass now"
            hint={`Last pass: ${graph.stats.lastUpdateAt ? logTime(graph.stats.lastUpdateAt) : 'never'}. ${graph.stats.updates} passes so far, ${graph.stats.totalEncoded} memories formed, ${graph.stats.totalPruned} lost, ${graph.stats.totalRecalls} recalls.`}
          >
            <div className="set-actions">
              <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => onUpdate(true)} title="Re-read this conversation from the very start">
                Re-read all
              </button>
              <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => onUpdate(false)}>
                {busy ? <><GlobeLoader size={13} /> {busy}</> : 'Consolidate new messages'}
              </button>
            </div>
          </SettingRow>
          <SettingRow label="Erase this mind" hint="Forgets everything they learned in this conversation. Other conversations are not touched.">
            <div className="set-actions">
              <button className="btn btn-ghost btn-sm mind-danger" disabled={!!busy} onClick={onWipe}><Trash2 size={13} /> Erase memories</button>
            </div>
          </SettingRow>
        </section>
      </div>
    </div>
  );
}

/** What the share works out to on the current model. */
function BudgetNote({ limits }: { limits: ModelLimits | null }) {
  if (!limits) return <>Model window unknown, so a conservative default is used.</>;
  return (
    <>
      {limits.model} reads {limits.contextTokens.toLocaleString()} tokens.
      {limits.plan && ` This mind needs about ${limits.plan.brainBudget.toLocaleString()} of the ${limits.plan.brainCap.toLocaleString()} it may use.`}
      {' '}The rest is always the conversation.
    </>
  );
}

/** The vitals strip's lead tile: mood is the one reading that is not a 0–100 gauge. */
function MoodTile({ mood }: { mood: BrainGraph['mood'] }) {
  return (
    <div className="viz-vital viz-vital-mood" role="listitem"
      title={`valence ${mood.valence.toFixed(2)} · arousal ${mood.arousal.toFixed(2)} · dominance ${mood.dominance.toFixed(2)}`}>
      <span className="viz-vital-label">Mood</span>
      <span className="viz-vital-value viz-vital-word-lg">{mood.label}</span>
      <PolarityBar value={mood.valence} label="Valence" />
      <span className="viz-vital-word">arousal {mood.arousal.toFixed(2)}</span>
    </div>
  );
}


export function StoryView({
  graph, idle, onSelect,
}: {
  graph: BrainGraph;
  idle: BrainAuditEntry[];
  onSelect: (id: string) => void;
}) {
  const chapters = useMemo(() => {
    const byChapter = new Map<string, BrainGraphNode[]>();
    for (const n of graph.nodes) {
      const key = n.chapterId ?? '__loose__';
      byChapter.set(key, [...(byChapter.get(key) ?? []), n]);
    }
    const rows = graph.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
      nodes: (byChapter.get(c.id) ?? []).sort((a, b) => a.encodedAt - b.encodedAt),
    }));
    const loose = byChapter.get('__loose__') ?? [];
    if (loose.length) {
      rows.push({
        id: '__loose__',
        title: 'Unfiled',
        startedAt: Math.min(...loose.map((n) => n.encodedAt)),
        endedAt: undefined,
        nodes: loose.sort((a, b) => a.encodedAt - b.encodedAt),
      });
    }
    /**
     * Newest chapter first, like the log and the idle strip above it.
     *
     * `nodes` stays in encoding order because the emotional band below reads as a
     * trace — left to right is past to present, and flipping it would draw the
     * arc backwards. Only the list under it is reversed, at the point of render.
     */
    return rows.sort((a, b) => b.startedAt - a.startedAt);
  }, [graph]);

  const runs = useMemo(() => foldRuns(idle), [idle]);

  return (
    <div className="mind-story m-fade">
      <div className="mind-story-overview">
        <section className="panel mind-panel" aria-label="Emotional arc">
          <h2 className="t-label">Emotional arc</h2>
          <p className="t-caption">
            How every memory felt, in the order it was laid down. Bigger dots were more charged; faint ones
            have slipped away. Hairlines mark where a chapter began.
          </p>
          <EmotionArc nodes={graph.nodes} chapters={graph.chapters} onSelect={onSelect} />
        </section>
        <section className="panel mind-panel" aria-label="What they remember">
          <h2 className="t-label">What they remember</h2>
          <KindBars nodes={graph.nodes} labels={KIND_LABEL} />
        </section>
      </div>
      {idle.length > 0 && (
        <section className="panel mind-panel" aria-label="Idle mind">
          <h2 className="t-label">Idle mind</h2>
          <p className="t-caption">
            What happened in their head between turns. Most ticks do nothing; the ones below did not.
          </p>
          <ol className="mind-idle-list">
            {runs.slice(0, 8).map(({ entry, times }) => (
              <li key={entry.id}>
                <span className="mind-log-time">{logTime(entry.at)}</span>
                <span>{entry.summary}{times > 1 && <em> ×{times}</em>}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {chapters.map((ch) => (
        <section key={ch.id} className="mind-chapter">
          <header className="mind-chapter-head">
            <h2 className="t-label">{ch.title}</h2>
            <span className="t-caption">
              {new Date(ch.startedAt).toLocaleDateString()}
              {ch.endedAt ? ` – ${new Date(ch.endedAt).toLocaleDateString()}` : ' – now'} · {ch.nodes.length} memories
            </span>
          </header>
          <div className="mind-emoband" title="Emotional trace across this stretch">
            {ch.nodes.map((n) => (
              <i
                key={n.id}
                style={{
                  background: n.valence >= 0
                    ? `hsl(${38 + n.valence * 22} ${(20 + Math.abs(n.valence) * 55).toFixed(0)}% 50%)`
                    : `hsl(${352 + n.valence * 14} ${(20 + Math.abs(n.valence) * 55).toFixed(0)}% 50%)`,
                  height: `${18 + n.arousal * 26}px`,
                  opacity: n.status === 'dormant' ? 0.2 : n.status === 'faded' ? 0.5 : 1,
                }}
                onClick={() => onSelect(n.id)}
                title={`${n.gist} — ${n.emotion}`}
              />
            ))}
          </div>
          <ul className="mind-chapter-list">
            {/* Newest first — and so the 40 shown are the newest 40, not the oldest. */}
            {ch.nodes.slice().reverse().slice(0, 40).map((n) => (
              <li key={n.id}>
                <button onClick={() => onSelect(n.id)} data-status={n.status}>
                  <span className={`mind-tag mind-tag-${n.kind}`}>{KIND_LABEL[n.kind] ?? n.kind}</span>
                  {n.drifted && <span className="mind-tag mind-tag-drift">drifted</span>}
                  <span className="mind-chapter-gist">{n.gist}</span>
                  <span className="t-caption">{new Date(n.encodedAt).toLocaleDateString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!chapters.length && <p className="t-caption" style={{ padding: 20 }}>No chapters yet.</p>}
    </div>
  );
}

/** "24 Dec, 03:04": the seconds and the year only make every row longer. */
const logTime = (at: number) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The same event many ticks in a row is one line with a count, not a wall of copies. */
function foldRuns(entries: BrainAuditEntry[]) {
  const out: { entry: BrainAuditEntry; oldest: number; times: number }[] = [];
  for (const entry of entries) {
    const last = out[out.length - 1];
    if (last && last.entry.kind === entry.kind && last.entry.summary === entry.summary) {
      last.times++;
      last.oldest = entry.at;
    } else out.push({ entry, oldest: entry.at, times: 1 });
  }
  return out;
}

function LogView({ entries, error, onRetry }: { entries: BrainAuditEntry[]; error: string; onRetry: () => void }) {
  return (
    <div className="mind-log m-fade">
      <section className="set-card" aria-label="Log">
        <header className="set-card-head">
          <h2>Log</h2>
          <p>Every change the memory engine made, and why. Nothing happens to a character’s mind that you cannot audit.</p>
        </header>
        {error && (
          <div className="page-error mind-log-none" role="alert">
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Retry</button>
          </div>
        )}
        {!error && !entries.length && <p className="t-caption mind-log-none">No passes recorded yet.</p>}
        {foldRuns(entries).map(({ entry: e, oldest, times }) => (
          <div key={e.id} className={`mind-log-row mind-log-${e.kind}`}>
            <span className="mind-log-time" title={new Date(e.at).toLocaleString()}>{logTime(e.at)}</span>
            <span className={`mind-tag mind-tag-${e.kind}`}>{e.kind}</span>
            <span className="mind-log-summary">{e.summary}{times > 1 && <em> ×{times}, since {logTime(oldest)}</em>}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
