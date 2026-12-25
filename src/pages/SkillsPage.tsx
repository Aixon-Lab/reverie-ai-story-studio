/**
 * Skills — the global craft library.
 *
 * One screen owns the whole lifecycle: what exists, what is switched on, what
 * each one costs, and the editor that writes them. The switches sit next to the
 * token cost on purpose — a skill's price is the only thing that decides
 * whether having ten of them is clever or ruinous, and hiding it in a settings
 * panel is how people end up with a context window full of documents nobody
 * chose.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Skill, SkillMode, SkillsSettings } from '@shared/skills/types';
import { MAX_SKILL_SHARE } from '@shared/skills/types';
import { Range } from '../components/Range';
import { api, streamSkillDraft, type SkillDraft } from '../api';
import { useApp } from '../store';
import { useConfirm } from '../components/ConfirmDialog';
import { GlobeLoader, PageLoader } from '../components/GlobeLoader';
import { SoftReveal } from '../components/SoftReveal';
import { AiGlyph } from '../components/motion/AiGlyph';
import { Presence } from '../components/motion/Presence';
import { AsyncButton, StatusPill, useModal, useStatus } from '../components/pageKit';
import { useMergedSave } from '../lib/useMergedSave';

type Draft = Partial<Skill> & { keywordsText?: string; tagsText?: string };
type SkillSettings = SkillsSettings;

/** Unsaved editor work, set aside while you are on another page. Memory only. */
let setAside: null | { id: string | null; draft: Draft; baseline: string } = null;

export function SkillsPage() {
  const { settings, saveSettings } = useApp();
  const confirm = useConfirm();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState('');
  const toast = useStatus();
  const flash = toast.flash;
  const [loadError, setLoadError] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  /** The draft as last opened or saved; anything else is unsaved work. */
  const baseline = useRef('');
  /** One per opened document, so a late save never lands on another one. */
  const [session, setSession] = useState(0);
  const sessionRef = useRef(0);
  /** Settings changes shown at once, written once the hand stops. */
  const [pending, setPending] = useState<Partial<SkillSettings>>({});
  const [maxText, setMaxText] = useState<string | null>(null);
  const [rosterTokens, setRosterTokens] = useState(0);
  const [authoring, setAuthoring] = useState(false);
  const [ready, setReady] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const cfg = settings ? { ...settings.skills, ...pending } as SkillSettings : undefined;

  const writeSettings = useMergedSave<Partial<SkillSettings>>(async (patch) => {
    try {
      // Built when it is sent, so a queued save never carries stale fields.
      await saveSettings((s) => ({ skills: { ...s.skills, ...patch } as SkillSettings }));
    } catch (err: any) {
      toast.fail(`Could not save that setting: ${err?.message ?? 'unknown error'}`);
    }
    setPending((now) => Object.fromEntries(
      Object.entries(now).filter(([k, v]) => patch[k as keyof SkillSettings] !== v),
    ) as Partial<SkillSettings>);
  });
  const setSkillsConfig = (patch: Partial<SkillSettings>) => {
    setPending((now) => ({ ...now, ...patch }));
    writeSettings(patch);
  };

  const refresh = useCallback(async () => {
    try {
      const [list, roster] = await Promise.all([api.listSkills(), api.skillRoster()]);
      setSkills(list);
      setRosterTokens(roster.tokens);
      setLoadError('');
    } catch (err: any) {
      setLoadError(err?.message ?? 'Could not load your skills.');
      throw err;
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => { void refresh().catch(() => {}); }, [refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) =>
      s.name.toLowerCase().includes(q)
      || s.description.toLowerCase().includes(q)
      || s.tags.some((t) => t.toLowerCase().includes(q)));
  }, [skills, query]);

  /** Tokens spent on every turn no matter what — the honest cost of `always`. */
  const alwaysCost = useMemo(
    () => skills.filter((s) => s.enabled && s.mode === 'always').reduce((n, s) => n + s.tokens, 0),
    [skills],
  );

  const unsaved = () => !!draft && JSON.stringify(draft) !== baseline.current;

  const latest = useRef({ id: selectedId, draft });
  latest.current = { id: selectedId, draft };
  useEffect(() => {
    if (setAside) {
      const work = setAside;
      setAside = null;
      latest.current = { id: work.id, draft: work.draft };
      setSession(++sessionRef.current);
      baseline.current = work.baseline;
      setSelectedId(work.id);
      setDraft(work.draft);
      flash('Your unsaved changes are still here');
    }
    return () => {
      const { id, draft: now } = latest.current;
      if (now && JSON.stringify(now) !== baseline.current) setAside = { id, draft: now, baseline: baseline.current };
    };
  }, []);

  async function mayDiscard() {
    if (!unsaved()) return true;
    return confirm({
      title: 'Discard unsaved changes?',
      body: 'This skill has edits that are not saved yet.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      danger: true,
    });
  }

  /** `saved: false` marks a draft that exists only here (AI written). */
  function show(id: string | null, next: Draft | null, saved = true) {
    setSession(++sessionRef.current);
    baseline.current = saved ? JSON.stringify(next) : '';
    setSelectedId(id);
    setDraft(next);
  }

  async function openEditor(skill: Skill | null) {
    if (skill && skill.id === selectedId) return;
    if (!(await mayDiscard())) return;
    if (!skill) {
      show(null, {
        name: '', description: '', body: '', mode: 'auto', priority: 50,
        stickyTurns: 2, enabled: true, keywordsText: '', tagsText: '',
      });
      return;
    }
    show(skill.id, asDraft(skill));
  }

  async function closeEditor() {
    if (await mayDiscard()) show(null, null);
  }

  async function saveDraft() {
    if (!draft) return;
    if (!draft.name?.trim()) return flash('Give the skill a name first.');
    if (!draft.body?.trim()) return flash('A skill with no document has nothing to teach.');

    const payload: Partial<Skill> = {
      ...draft,
      name: draft.name.trim(),
      description: draft.description?.trim() ?? '',
      keywords: splitField(draft.keywordsText),
      tags: splitField(draft.tagsText),
    };
    delete (payload as Draft).keywordsText;
    delete (payload as Draft).tagsText;

    const opened = sessionRef.current;
    const sent = draft;
    try {
      const saved = selectedId
        ? await api.updateSkill(selectedId, payload)
        : await api.createSkill(payload);
      if (sessionRef.current === opened) {
        const next = asDraft(saved);
        baseline.current = JSON.stringify(next);
        setSelectedId(saved.id);
        // Keep anything typed while the request was out.
        setDraft((now) => (now === sent ? next : now));
      }
      flash('Saved');
      await refresh().catch(() => {});
    } catch (err: any) {
      toast.fail(`Could not save: ${err?.message ?? 'unknown error'}`);
    }
  }

  async function patchSkill(skill: Skill, patch: Partial<Skill>) {
    const opened = sessionRef.current;
    const isOpen = selectedId === skill.id;
    setSkills((list) => list.map((s) => (s.id === skill.id ? { ...s, ...patch } : s)));
    try {
      const saved = await api.updateSkill(skill.id, { ...skill, ...patch });
      setSkills((list) => list.map((s) => (s.id === saved.id ? saved : s)));
      if (isOpen && sessionRef.current === opened) {
        // Only the switched field moves into the open editor; typing stays.
        baseline.current = baseline.current && JSON.stringify({ ...JSON.parse(baseline.current), ...patch });
        setDraft((now) => now && { ...now, ...patch });
      }
    } catch (err: any) {
      setSkills((list) => list.map((s) => (s.id === skill.id ? skill : s)));
      toast.fail(`Could not change “${skill.name}”: ${err?.message ?? 'unknown error'}`);
      return;
    }
    void api.skillRoster().then((r) => setRosterTokens(r.tokens)).catch(() => {});
  }

  async function removeSkill(skill: Skill) {
    const ok = await confirm({
      title: `Delete “${skill.name}”?`,
      body: 'The document is gone for good. Chats that had it armed simply stop using it.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setRemoving(skill.id);
    try {
      await api.deleteSkill(skill.id);
      if (selectedId === skill.id) show(null, null);
      await refresh().catch(() => {});
      flash('Deleted');
    } catch (err: any) {
      toast.fail(`Could not delete: ${err?.message ?? 'unknown error'}`);
    } finally {
      setRemoving(null);
    }
  }

  async function onFile(file: File) {
    try {
      const text = await file.text();
      const skill = file.name.endsWith('.json')
        ? await api.importSkill({ filename: file.name, json: JSON.parse(text) })
        : await api.importSkill({ filename: file.name, text });
      await refresh();
      await openEditor(skill);
      flash(`Imported ${skill.name}`);
    } catch (err: any) {
      toast.fail(err?.message ?? 'Import failed.');
    }
  }

  async function exportSkill(skill: Skill) {
    try {
      const { filename, text } = await api.exportSkill(skill.id);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.fail(`Could not export: ${err?.message ?? 'unknown error'}`);
    }
  }

  if (!settings || !ready) return <PageLoader label="Opening skills…" />;

  return (
    <div className="skills-page">
      <header className="skills-head">
        <div>
          <h1 className="t-display-md">Skills</h1>
          <p className="t-body-lg t-faint" style={{ maxWidth: 620, marginTop: 6 }}>
            Craft documents every character can draw on. Only a one-line summary travels each
            turn; the full document is loaded once a scene actually calls for it, and it takes
            effect from the turn after that.
          </p>
        </div>
        <div className="skills-head-meters">
          <Meter label="Skills" value={String(skills.filter((s) => s.enabled).length)} sub={`${skills.length} total`} />
          <Meter label="Per-turn roster" value={`~${rosterTokens}`} sub="tokens, always sent" />
          <Meter
            label="Always-on"
            value={`~${alwaysCost}`}
            sub={alwaysCost ? 'tokens, every turn' : 'nothing pinned on'}
            warn={alwaysCost > 4000}
          />
        </div>
      </header>

      <section className="panel skills-settings">
        <div className="skills-settings-row">
          <Switch
            checked={cfg?.enabled !== false}
            onChange={(v) => setSkillsConfig({ enabled: v })}
            label="Skills enabled"
          />
          <label className="skills-field">
            <span className="field-label">Selection</span>
            <select
              className="input"
              value={cfg?.selection ?? 'auto'}
              onChange={(e) => setSkillsConfig({ selection: e.target.value as any })}
            >
              <option value="auto">Automatic — the story decides</option>
              <option value="manual">Manual — only what I pin</option>
              <option value="off">Off — inject nothing</option>
            </select>
          </label>
          <label className="skills-field">
            <span className="field-label">Max at once</span>
            <input
              className="input" type="number" min={1} max={8}
              value={maxText ?? cfg?.maxActive ?? 3}
              onChange={(e) => {
                setMaxText(e.target.value);
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 1 && n <= 8) setSkillsConfig({ maxActive: n });
              }}
              onBlur={() => setMaxText(null)}
            />
          </label>
          <label className="skills-field">
            <span className="field-label">
              Context share — {Math.round((cfg?.shareOfContext ?? 0.25) * 100)}%
            </span>
            <Range
              min={5} max={Math.round(MAX_SKILL_SHARE * 100)} step={1}
              value={Math.round((cfg?.shareOfContext ?? 0.25) * 100)}
              onChange={(e) => setSkillsConfig({ shareOfContext: Number(e.target.value) / 100 })}
            />
          </label>
        </div>
        <p className="t-caption t-faint" style={{ marginTop: 10 }}>
          Skills are the last claimant on context: the system prompt, memory and a floor of chat
          history are all served first. When a skill will not fit whole it is cut to its sections,
          then to a summary, then dropped — and every token it does not take goes back to the
          transcript, which is why switching skills off makes replies remember further back.
        </p>
        <div className="skills-settings-row" style={{ marginTop: 12 }}>
          <Switch
            checked={cfg?.inlineSelector !== false}
            onChange={(v) => setSkillsConfig({ inlineSelector: v })}
            label="Ride the reply (no extra API call)"
          />
          <Switch
            checked={cfg?.scoutFallback !== false}
            onChange={(v) => setSkillsConfig({ scoutFallback: v })}
            label="Fallback check when a model ignores it"
          />
        </div>
      </section>

      <div className="skills-toolbar">
        <input
          className="input skills-search" placeholder="Search skills…"
          value={query} onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn btn-primary btn-sm" onClick={() => void openEditor(null)}>New skill</button>
        <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>Import file</button>
        <button className="btn btn-secondary btn-sm" onClick={async () => { if (await mayDiscard()) setAuthoring(true); }}><AiGlyph size={14} /> Write one with AI</button>
        <input
          ref={fileRef} type="file" accept=".md,.txt,.json" style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void onFile(file);
          }}
        />
      </div>

      <div className="skills-body">
        <div className="skills-list">
          {!!loadError && (
            <div className="panel skills-empty m-fade" role="alert">
              <p className="t-body">Your skills did not load.</p>
              <p className="t-caption t-faint">{loadError}</p>
              <AsyncButton className="btn btn-secondary btn-sm" busyLabel="Retrying…" onClick={() => refresh().catch(() => {})}>
                Retry
              </AsyncButton>
            </div>
          )}
          {!filtered.length && !loadError && (
            <div className="panel skills-empty">
              <p className="t-body">
                {skills.length ? 'Nothing matches that search.' : 'No skills yet.'}
              </p>
              <p className="t-caption t-faint">
                A skill is a broad document about doing one thing well — writing a fight, cooking,
                reading a room, navigation. Keep them setting-agnostic so any character in any world
                can adapt them.
              </p>
            </div>
          )}
          {filtered.map((skill) => (
            <article
              key={skill.id}
              className={`panel skill-card${selectedId === skill.id ? ' is-open' : ''}${skill.enabled ? '' : ' is-off'}${removing === skill.id ? ' is-removing' : ''}`}
              aria-busy={removing === skill.id}
            >
              <div className="skill-card-head">
                <Switch
                  checked={skill.enabled}
                  onChange={(v) => void patchSkill(skill, { enabled: v })}
                  label=""
                />
                <button className="skill-card-title" onClick={() => void openEditor(skill)}>
                  <span className="t-body-lg">{skill.name}</span>
                  <span className="t-caption t-faint">{skill.description || 'No summary — the router is flying blind.'}</span>
                </button>
                <span className={`skill-cost${skill.tokens > 3000 ? ' is-heavy' : ''}`}>~{skill.tokens} tok</span>
              </div>
              <div className="skill-card-foot">
                <ModePicker value={skill.mode} onChange={(mode) => void patchSkill(skill, { mode })} />
                {skill.tags.map((t) => <span key={t} className="chip skill-tag">{t}</span>)}
                <span className="skills-spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => void openEditor(skill)}>Edit</button>
                <AsyncButton className="btn btn-ghost btn-sm" busyLabel="Export" onClick={() => exportSkill(skill)}>Export</AsyncButton>
                <button className="btn btn-ghost btn-sm btn-danger" onClick={() => void removeSkill(skill)}>Delete</button>
              </div>
            </article>
          ))}
        </div>

        <Presence>{draft && (
          <aside className="panel skill-editor">
            <div key={session} className="m-fade">
            <div className="skill-editor-head">
              <h2 className="t-body-lg">{selectedId ? 'Edit skill' : 'New skill'}</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => void closeEditor()}>Close</button>
            </div>

            <label className="field-label">Name</label>
            <input className="input" value={draft.name ?? ''} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />

            <label className="field-label" style={{ marginTop: 10 }}>
              One-line summary <span className="t-faint">— the only thing the router reads</span>
            </label>
            <input
              className="input" value={draft.description ?? ''}
              placeholder="When two people are actually trying to hurt each other."
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />

            <div className="skill-editor-grid">
              <label>
                <span className="field-label">Mode</span>
                <select
                  className="input" value={draft.mode ?? 'auto'}
                  onChange={(e) => setDraft({ ...draft, mode: e.target.value as SkillMode })}
                >
                  <option value="auto">Auto — chosen per scene</option>
                  <option value="always">Always on — every turn</option>
                  <option value="manual">Manual — only where pinned</option>
                </select>
              </label>
              <label>
                <span className="field-label">Priority</span>
                <input
                  className="input" type="number" min={0} max={100}
                  value={draft.priority ?? 50}
                  onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })}
                />
              </label>
              <label>
                <span className="field-label">Stays loaded (turns)</span>
                <input
                  className="input" type="number" min={0} max={20}
                  value={draft.stickyTurns ?? 2}
                  onChange={(e) => setDraft({ ...draft, stickyTurns: Number(e.target.value) })}
                />
              </label>
            </div>

            <label className="field-label" style={{ marginTop: 10 }}>Keywords</label>
            <input
              className="input" placeholder="fight, punch, blade, dodge"
              value={draft.keywordsText ?? ''}
              onChange={(e) => setDraft({ ...draft, keywordsText: e.target.value })}
            />
            <p className="t-caption t-faint" style={{ marginTop: 4 }}>
              Local hints only — they decide which skills are worth showing the router, never
              whether one gets used.
            </p>

            <label className="field-label" style={{ marginTop: 10 }}>Tags</label>
            <input
              className="input" placeholder="action, physical"
              value={draft.tagsText ?? ''}
              onChange={(e) => setDraft({ ...draft, tagsText: e.target.value })}
            />

            <label className="field-label" style={{ marginTop: 10 }}>
              Document <span className="t-faint">— ~{estimateClientTokens(draft.body ?? '')} tokens</span>
            </label>
            <textarea
              className="textarea skill-body"
              rows={18}
              placeholder={'## Core principles\n…\n\n## How it reads on the page\n…'}
              value={draft.body ?? ''}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
            <p className="t-caption t-faint" style={{ marginTop: 4 }}>
              Use <code>##</code> headings: when the budget is tight whole sections are dropped
              from the bottom rather than the text being cut mid-sentence.
            </p>

            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <AsyncButton className="btn btn-primary btn-sm" busyLabel="Saving…" onClick={saveDraft}>Save</AsyncButton>
              <button className="btn btn-secondary btn-sm" onClick={() => void closeEditor()}>Cancel</button>
            </div>
            </div>
          </aside>
        )}</Presence>
      </div>

      <Presence>{authoring && (
        <SkillAuthor
          onClose={() => setAuthoring(false)}
          onDraft={(d) => {
            // Unsaved edits were settled before this window opened.
            setAuthoring(false);
            show(null, {
              ...d, enabled: true, mode: 'auto', priority: 50, stickyTurns: 2,
              keywordsText: d.keywords.join(', '), tagsText: d.tags.join(', '),
            }, false);
          }}
        />
      )}</Presence>
      <StatusPill text={toast.text} error={toast.error} onDismiss={toast.clear} />
    </div>
  );
}

// --------------------------------------------------------------- AI author

function SkillAuthor({ onClose, onDraft }: { onClose: () => void; onDraft: (d: SkillDraft) => void }) {
  const [idea, setIdea] = useState('');
  const [depth, setDepth] = useState<'brief' | 'standard' | 'deep'>('standard');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancelRef = useRef<(() => void) | null>(null);
  const preRef = useRef<HTMLPreElement>(null);
  // Escape never throws away a document that is being written.
  const dialog = useModal(() => { if (!busy) onClose(); });

  useEffect(() => () => cancelRef.current?.(), []);
  useEffect(() => {
    if (preRef.current) preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [text]);

  function start() {
    if (!idea.trim()) return setError('Say what the skill is about first.');
    setError('');
    setText('');
    setBusy(true);
    cancelRef.current = streamSkillDraft({ idea: idea.trim(), depth }, {
      onDelta: (t) => setText((prev) => prev + t),
      onDone: (draft) => { setBusy(false); onDraft(draft); },
      onError: (message) => { setBusy(false); setError(message); },
    });
  }

  return (
    <div className="skill-modal-root">
      <div className="skill-modal-backdrop m-scrim" onClick={() => !busy && onClose()} />
      <div ref={dialog} className="panel skill-modal m-dialog" role="dialog" aria-modal="true" aria-label="Write a skill">
        <div className="skill-editor-head">
          <h2 className="t-body-lg">Write a skill</h2>
          <button className="btn btn-ghost btn-sm" onClick={() => { cancelRef.current?.(); onClose(); }}>Close</button>
        </div>
        <p className="t-caption t-faint" style={{ marginBottom: 10 }}>
          Describe the craft, not the story. The document is written to stay setting-agnostic so
          the same one serves a duelling master and someone who has never thrown a punch — and it
          lands in the editor for you to read before it can affect anything.
        </p>

        <label className="field-label">Idea</label>
        <input
          className="input" autoFocus disabled={busy}
          placeholder="how to write believable close-quarters martial arts"
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !busy) start(); }}
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
          <select className="input" style={{ maxWidth: 180 }} value={depth} disabled={busy}
            onChange={(e) => setDepth(e.target.value as any)}>
            <option value="brief">Brief</option>
            <option value="standard">Standard</option>
            <option value="deep">Deep</option>
          </select>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={start}>
            <span className="m-stack">
              <span data-off={busy ? '' : undefined}><AiGlyph size={14} /> Generate</span>
              <span data-off={busy ? undefined : ''}>{busy && <GlobeLoader size={13} />} Writing…</span>
            </span>
          </button>
          {busy && (
            <button className="btn btn-ghost btn-sm" onClick={() => { cancelRef.current?.(); setBusy(false); }}>
              Stop
            </button>
          )}
        </div>

        <SoftReveal show={!!error}>
          <p className="t-caption page-field-error" role="alert">{error}</p>
        </SoftReveal>
        <SoftReveal show={busy || !!text}>
          <pre ref={preRef} className="skill-stream is-fixed">{text}</pre>
        </SoftReveal>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ pieces

function Meter({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className={`skills-meter${warn ? ' is-warn' : ''}`}>
      <span className="t-caption t-faint">{label}</span>
      <strong>{value}</strong>
      <span className="t-caption t-faint">{sub}</span>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="skill-switch" title={label || (checked ? 'Enabled' : 'Disabled')}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="skill-switch-track"><span className="skill-switch-thumb" /></span>
      {label && <span className="t-body">{label}</span>}
    </label>
  );
}

function ModePicker({ value, onChange }: { value: SkillMode; onChange: (m: SkillMode) => void }) {
  const modes: { id: SkillMode; label: string; title: string }[] = [
    { id: 'auto', label: 'Auto', title: 'The story decides when this loads.' },
    { id: 'always', label: 'Always', title: 'Loaded every turn — spends its full cost forever.' },
    { id: 'manual', label: 'Manual', title: 'Never auto-selected; only where you pin it in a chat.' },
  ];
  return (
    <div className="skill-modes">
      {modes.map((m) => (
        <button
          key={m.id} title={m.title}
          aria-pressed={value === m.id}
          className={`chip skill-mode${value === m.id ? ' active' : ''}`}
          onClick={() => onChange(m.id)}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function asDraft(skill: Skill): Draft {
  return { ...skill, keywordsText: skill.keywords.join(', '), tagsText: skill.tags.join(', ') };
}

function splitField(value?: string): string[] {
  return (value ?? '').split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
}

/** Mirrors the server estimator closely enough to price an editor field. */
function estimateClientTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(Math.max(text.split(/\s+/).length * 1.35, text.length / 3.6));
}
