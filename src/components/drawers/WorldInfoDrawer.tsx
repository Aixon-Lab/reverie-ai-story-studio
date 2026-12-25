/** World Info — lorebook list + full entry editor (ST parity). */
import { useEffect, useRef, useState } from 'react';
import type { Lorebook, WIEntry } from '@shared/types';
import { WILogic, WIPosition } from '@shared/types';
import { api } from '../../api';
import { useApp } from '../../store';
import { DrawerHeader } from './DrawerHost';
import { useConfirm, usePrompt } from '../ConfirmDialog';
import { SoftReveal } from '../SoftReveal';
import { DraftNumber, useCloseGuard, useStatus } from './drawerKit';

function blankEntry(uid: number): WIEntry {
  return {
    uid,
    key: [],
    keysecondary: [],
    comment: '',
    content: '',
    constant: false,
    selective: false,
    selectiveLogic: WILogic.AND_ANY,
    order: 100,
    position: WIPosition.Before,
    disable: false,
    excludeRecursion: false,
    preventRecursion: false,
    delayUntilRecursion: false,
    probability: 100,
    useProbability: true,
    depth: 4,
    role: 0,
    group: '',
    groupOverride: false,
    groupWeight: 100,
    scanDepth: null,
    caseSensitive: null,
    matchWholeWords: null,
  };
}

/** Unsaved editor work, kept if the drawer is switched away from. */
let stash: { draft: Lorebook; entryIdx: number } | null = null;

const splitKeys = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean);

/** Keys are typed as text; commas and spaces stay exactly as typed. */
function KeysInput({ keys, onKeys }: { keys: string[]; onKeys: (keys: string[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input className="input" value={text ?? keys.join(', ')}
      onChange={(e) => { setText(e.target.value); onKeys(splitKeys(e.target.value)); }}
      onBlur={() => setText(null)} />
  );
}

export function WorldInfoDrawer({ onClose }: { onClose: () => void }) {
  const confirm = useConfirm();
  const { settings, lorebooks, saveSettings, refreshLorebooks } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const ask = usePrompt();
  const [draft, setDraft] = useState<Lorebook | null>(() => stash?.draft ?? null);
  const [entryIdx, setEntryIdx] = useState(() => stash?.entryIdx ?? 0);
  const [dirty, setDirty] = useState(() => !!stash);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [status, show] = useStatus();
  const latest = useRef({ draft, entryIdx, dirty });
  latest.current = { draft, entryIdx, dirty };

  useEffect(() => () => {
    const { draft: d, entryIdx: i, dirty: unsaved } = latest.current;
    stash = d && unsaved ? { draft: d, entryIdx: i } : null;
  }, []);

  /** True when it is fine to drop the editor. */
  async function discard() {
    if (!latest.current.dirty) return true;
    const ok = await confirm({
      title: 'Discard unsaved changes?',
      body: 'This lorebook has edits that are not saved.',
      confirmLabel: 'Discard',
      danger: true,
    });
    // Cleared in state too: the closing drawer renders again before it unmounts.
    if (ok) { latest.current.dirty = false; setDirty(false); }
    return ok;
  }
  useCloseGuard(discard);

  if (!settings) return null;

  const wi = settings.wiSettings;
  const entry = draft?.entries[entryIdx] ?? null;

  function edit(next: Lorebook) {
    setDraft(next);
    setDirty(true);
  }

  function openBook(id: string) {
    // Read the store directly: a book created a moment ago is not in this render's list.
    const b = useApp.getState().lorebooks.find((x) => x.id === id);
    if (!b) return;
    setDraft(JSON.parse(JSON.stringify(b)));
    setEntryIdx(0);
    setDirty(false);
    setError('');
    show(null);
  }

  async function backToList() {
    if (!await discard()) return;
    stash = null;
    setDirty(false);
    setDraft(null);
    show(null);
  }

  async function saveBook() {
    if (!draft || saving) return;
    const sent = draft;
    setSaving(true);
    try {
      await api.updateLorebook(sent.id, sent);
      await refreshLorebooks();
      // Anything typed while this was in flight is still unsaved.
      if (latest.current.draft === sent) { setDirty(false); stash = null; }
      show({ text: 'Saved' });
    } catch (err: any) {
      show({ text: err?.message || 'Could not save the lorebook.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  /** Every list action reports its own failure. */
  async function attempt(work: () => Promise<unknown>, failed: string) {
    setError('');
    try {
      await work();
    } catch (err: any) {
      setError(err?.message ? `${failed} ${err.message}` : failed);
    }
  }

  const setGlobal = (id: string, on: boolean) => saveSettings((s) => ({
    globalLorebooks: on
      ? [...s.globalLorebooks.filter((x) => x !== id), id]
      : s.globalLorebooks.filter((x) => x !== id),
  }));

  async function createBook() {
    const name = await ask({ title: 'New lorebook', label: 'Lorebook name', initial: 'New Lorebook', confirmLabel: 'Create' });
    if (!name?.trim()) return;
    setCreating(true);
    await attempt(async () => {
      const created = await api.createLorebook({ name: name.trim(), entries: [blankEntry(0)] });
      await refreshLorebooks();
      await setGlobal(created.id, true);
      openBook(created.id);
    }, 'Could not create the lorebook.');
    setCreating(false);
  }

  function patchEntry(patch: Partial<WIEntry>) {
    if (!draft || !entry) return;
    const entries = draft.entries.map((e, i) => (i === entryIdx ? { ...e, ...patch } : e));
    edit({ ...draft, entries });
  }

  function addEntry() {
    if (!draft) return;
    const uid = Math.max(0, ...draft.entries.map((e) => e.uid)) + 1;
    edit({ ...draft, entries: [...draft.entries, blankEntry(uid)] });
    setEntryIdx(draft.entries.length);
  }

  async function deleteEntry() {
    if (!draft || !entry) return;
    if (!await confirm({
      title: `Delete \u201c${entry.comment || entry.key.join(', ') || `Entry ${entry.uid}`}\u201d?`,
      body: 'It is removed when you save the lorebook.',
      confirmLabel: 'Delete entry',
      danger: true,
    })) return;
    edit({ ...draft, entries: draft.entries.filter((_, i) => i !== entryIdx) });
    setEntryIdx(Math.max(0, entryIdx - 1));
  }

  const setScan = (patch: Partial<typeof wi>) => saveSettings((s) => ({ wiSettings: { ...s.wiSettings, ...patch } }));

  // ---- list view ----
  if (!draft) {
    return (
      <>
        <DrawerHeader title="Lorebooks" onClose={onClose} />
        <div className="drawer-body m-fade">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={creating} onClick={() => void createBook()}>New Lorebook</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>Import</button>
            <input ref={fileRef} type="file" accept=".json" hidden onChange={async (e) => {
              const input = e.target;
              const f = input.files?.[0];
              if (!f) return;
              await attempt(async () => {
                const book = await api.importLorebook(f.name, JSON.parse(await f.text()));
                await refreshLorebooks();
                await setGlobal(book.id, true);
              }, `Could not import ${f.name}.`);
              input.value = '';
            }} />
          </div>
          <SoftReveal show={!!error}><p className="t-caption drawer-error" role="alert">{error}</p></SoftReveal>

          {lorebooks.length === 0 && <p className="t-caption">No lorebooks — create one or import ST world info JSON.</p>}
          {lorebooks.map((b) => {
            const on = settings.globalLorebooks.includes(b.id);
            return (
              <div key={b.id} className="panel" style={{ padding: 12, marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="checkbox"
                    checked={on}
                    title="Enable globally"
                    onChange={() => void setGlobal(b.id, !on)}
                  />
                  <button type="button" className="t-label" style={{ background: 'none', border: 'none', color: 'var(--ink)', cursor: 'pointer', flex: 1, textAlign: 'left' }}
                    onClick={() => openBook(b.id)}>
                    {b.name}
                  </button>
                  <span className="t-caption">{b.entries.length} entries</span>
                  <a className="btn btn-ghost btn-sm" href={`/api/lorebooks/${b.id}/export.json`}>Export</a>
                  <button type="button" className="btn btn-ghost btn-sm btn-danger" disabled={busyId === b.id} onClick={async () => {
                    if (!await confirm({
                      title: `Delete \u201c${b.name}\u201d?`,
                      body: 'The lorebook and all of its entries are removed.',
                      confirmLabel: 'Delete lorebook',
                      danger: true,
                    })) return;
                    setBusyId(b.id);
                    await attempt(async () => {
                      await api.deleteLorebook(b.id);
                      await refreshLorebooks();
                      await setGlobal(b.id, false);
                    }, 'Could not delete the lorebook.');
                    setBusyId(null);
                  }}>Delete</button>
                </div>
              </div>
            );
          })}

          <p className="t-section" style={{ margin: '20px 0 10px' }}>Scan settings</p>
          <label className="field-label">Depth</label>
          <DraftNumber value={wi.depth} delay={500} onCommit={(depth) => setScan({ depth })} />
          <label className="field-label" style={{ marginTop: 10 }}>Budget %</label>
          <DraftNumber value={wi.budgetPercent} delay={500} onCommit={(budgetPercent) => setScan({ budgetPercent })} />
          <label className="field-label" style={{ marginTop: 10 }}>Min activations</label>
          <DraftNumber value={wi.minActivations} delay={500} onCommit={(minActivations) => setScan({ minActivations })} />
          <label className="field-label" style={{ marginTop: 10 }}>Max recursion steps</label>
          <DraftNumber value={wi.maxRecursionSteps} delay={500} onCommit={(maxRecursionSteps) => setScan({ maxRecursionSteps })} />
          {(['recursive', 'caseSensitive', 'matchWholeWords'] as const).map((k) => (
            <label key={k} className="fmt-check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={wi[k]}
                onChange={(e) => void setScan({ [k]: e.target.checked })} />
              <span>{k === 'recursive' ? 'Recursive' : k === 'caseSensitive' ? 'Case sensitive' : 'Match whole words'}</span>
            </label>
          ))}
        </div>
      </>
    );
  }

  // ---- editor view ----
  return (
    <>
      <DrawerHeader title={draft.name} onClose={() => void backToList()}
        status={status ?? (dirty ? { text: 'Unsaved', tone: 'muted' } : null)} />
      <div className="drawer-body m-fade">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void backToList()}>← Books</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void saveBook()}>
            <span className="m-stack"><span data-off={saving || undefined}>Save</span><span data-off={!saving || undefined}>Saving…</span></span>
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addEntry}>+ Entry</button>
        </div>

        <label className="field-label">Book name</label>
        <input className="input" value={draft.name} onChange={(e) => edit({ ...draft, name: e.target.value })} />

        <label className="field-label" style={{ marginTop: 12 }}>Entries</label>
        <select className="input" value={entryIdx} onChange={(e) => setEntryIdx(Number(e.target.value))}>
          {draft.entries.map((e, i) => (
            <option key={e.uid} value={i}>
              {e.comment || e.key.join(', ') || `Entry ${e.uid}`}{e.disable ? ' (off)' : ''}
            </option>
          ))}
        </select>

        {entry && (
          <div key={entry.uid}>
            <label className="field-label" style={{ marginTop: 12 }}>Comment / title</label>
            <input className="input" value={entry.comment} onChange={(e) => patchEntry({ comment: e.target.value })} />

            <label className="field-label" style={{ marginTop: 10 }}>Primary keys (comma-separated)</label>
            <KeysInput keys={entry.key} onKeys={(key) => patchEntry({ key })} />

            <label className="field-label" style={{ marginTop: 10 }}>Secondary keys</label>
            <KeysInput keys={entry.keysecondary} onKeys={(keysecondary) => patchEntry({ keysecondary })} />

            <label className="field-label" style={{ marginTop: 10 }}>Content</label>
            <textarea className="textarea" rows={6} value={entry.content}
              onChange={(e) => patchEntry({ content: e.target.value })} />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
              <div>
                <label className="field-label">Order</label>
                <input className="input" type="number" value={entry.order}
                  onChange={(e) => patchEntry({ order: Number(e.target.value) })} />
              </div>
              <div>
                <label className="field-label">Position</label>
                <select className="input" value={entry.position}
                  onChange={(e) => patchEntry({ position: Number(e.target.value) as WIPosition })}>
                  <option value={0}>Before char</option>
                  <option value={1}>After char</option>
                  <option value={2}>AN top</option>
                  <option value={3}>AN bottom</option>
                  <option value={4}>At depth</option>
                  <option value={5}>EM top</option>
                  <option value={6}>EM bottom</option>
                </select>
              </div>
              <div>
                <label className="field-label">Depth (at-depth)</label>
                <input className="input" type="number" value={entry.depth}
                  onChange={(e) => patchEntry({ depth: Number(e.target.value) })} />
              </div>
              <div>
                <label className="field-label">Role (at-depth)</label>
                <select className="input" value={entry.role}
                  onChange={(e) => patchEntry({ role: Number(e.target.value) as 0 | 1 | 2 })}>
                  <option value={0}>System</option>
                  <option value={1}>User</option>
                  <option value={2}>Assistant</option>
                </select>
              </div>
              <div>
                <label className="field-label">Probability %</label>
                <input className="input" type="number" value={entry.probability}
                  onChange={(e) => patchEntry({ probability: Number(e.target.value) })} />
              </div>
              <div>
                <label className="field-label">Selective logic</label>
                <select className="input" value={entry.selectiveLogic}
                  onChange={(e) => patchEntry({ selectiveLogic: Number(e.target.value) as WILogic })}>
                  <option value={0}>AND ANY</option>
                  <option value={1}>NOT ALL</option>
                  <option value={2}>NOT ANY</option>
                  <option value={3}>AND ALL</option>
                </select>
              </div>
              <div>
                <label className="field-label">Inclusion group</label>
                <input className="input" value={entry.group}
                  onChange={(e) => patchEntry({ group: e.target.value })} />
              </div>
              <div>
                <label className="field-label">Group weight</label>
                <input className="input" type="number" value={entry.groupWeight}
                  onChange={(e) => patchEntry({ groupWeight: Number(e.target.value) })} />
              </div>
            </div>

            <div className="fmt-checks" style={{ marginTop: 10 }}>
              {([
                ['constant', 'Constant (always on)'],
                ['selective', 'Selective (use secondary keys)'],
                ['disable', 'Disabled'],
                ['useProbability', 'Use probability'],
                ['excludeRecursion', 'Exclude recursion'],
                ['preventRecursion', 'Prevent recursion'],
                ['groupOverride', 'Group override'],
              ] as const).map(([k, label]) => (
                <label key={k} className="fmt-check">
                  <input type="checkbox" checked={!!entry[k]}
                    onChange={(e) => patchEntry({ [k]: e.target.checked })} />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <button type="button" className="btn btn-ghost btn-sm btn-danger" style={{ marginTop: 12 }} onClick={() => void deleteEntry()}>
              Delete entry
            </button>
          </div>
        )}
      </div>
    </>
  );
}
