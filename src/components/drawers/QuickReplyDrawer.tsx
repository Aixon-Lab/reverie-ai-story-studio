/** Quick Reply sets — ST QR extension lite. */
import { useEffect, useRef, useState } from 'react';
import type { QuickReply, QuickReplySet } from '@shared/types';
import { api } from '../../api';
import { useApp } from '../../store';
import { useMergedSave } from '../../lib/useMergedSave';
import { useConfirm, usePrompt } from '../ConfirmDialog';
import { GlobeLoader } from '../GlobeLoader';
import { DrawerHeader } from './DrawerHost';
import { useStatus } from './drawerKit';

/** Edits the server has not accepted yet; they survive closing the drawer. */
const unsaved = new Map<string, QuickReplySet>();

export function QuickReplyDrawer({ onClose }: { onClose: () => void }) {
  const { settings, saveSettings } = useApp();
  const ask = usePrompt();
  const confirm = useConfirm();
  // The local list is the truth while open: replies from the server never overwrite it.
  const [sets, setSets] = useState<QuickReplySet[] | null>(null);
  const [setId, setSetId] = useState(settings?.activeQuickReplySetId ?? 'default');
  const [loadError, setLoadError] = useState('');
  const [creating, setCreating] = useState(false);
  const [status, show] = useStatus();
  const latest = useRef<QuickReplySet[]>([]);

  // Keyed by set id, so switching sets cannot send one set's edits to another.
  const save = useMergedSave<Record<string, QuickReplySet>>(async (changed) => {
    let failed = '';
    for (const next of Object.values(changed)) {
      try {
        await api.updateQuickReplySet(next.id, next);
        if (unsaved.get(next.id) === next) unsaved.delete(next.id);
      } catch (err: any) {
        failed = err?.message || 'Could not save.';
      }
    }
    if (failed) show({ text: `Not saved. ${failed}`, tone: 'error', retry: () => resend() });
    else show({ text: 'Saved' }, 1200);
  }, 500);
  function resend() {
    if (!unsaved.size) return;
    show({ text: 'Saving…', tone: 'muted' });
    save(Object.fromEntries(unsaved));
    save.flush();
  }

  async function load() {
    setLoadError('');
    try {
      const list = (await api.listQuickReplies()).map((s) => unsaved.get(s.id) ?? s);
      latest.current = list;
      setSets(list);
      if (!list.find((x) => x.id === setId) && list[0]) setSetId(list[0].id);
      if (unsaved.size) show({ text: 'Not saved yet.', tone: 'error', retry: resend });
    } catch (err: any) {
      setLoadError(err?.message || 'Could not load quick replies.');
    }
  }
  useEffect(() => { void load(); }, []);

  if (!settings) return null;
  const current = sets?.find((s) => s.id === setId) ?? sets?.[0];

  function update(next: QuickReplySet, now = false) {
    latest.current = latest.current.map((s) => (s.id === next.id ? next : s));
    unsaved.set(next.id, next);
    setSets(latest.current);
    save({ [next.id]: next });
    if (now) save.flush();
  }

  function patchReply(i: number, p: Partial<QuickReply>) {
    if (!current) return;
    update({ ...current, replies: current.replies.map((r, idx) => (idx === i ? { ...r, ...p } : r)) });
  }

  async function newSet() {
    const name = await ask({ title: 'New quick reply set', label: 'Set name', initial: 'My Replies', confirmLabel: 'Create' });
    if (!name?.trim()) return;
    setCreating(true);
    try {
      const created = await api.createQuickReplySet({ name: name.trim(), replies: [] });
      latest.current = [...latest.current, created];
      setSets(latest.current);
      setSetId(created.id);
      await saveSettings({ activeQuickReplySetId: created.id });
    } catch (err: any) {
      show({ text: err?.message || 'Could not create the set.', tone: 'error' });
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <DrawerHeader title="Quick replies" onClose={onClose} status={status} />
      <div className="drawer-body" onBlur={() => save.flush()}>
        <p className="t-caption" style={{ marginBottom: 12 }}>
          Buttons under the composer. Messages can be plain text or slash commands (e.g. /continue).
        </p>

        {!sets && (loadError ? (
          <p className="t-caption drawer-error" role="alert">
            {loadError}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button>
          </p>
        ) : <p className="t-caption drawer-loading"><GlobeLoader size={14} /> Loading…</p>)}

        {sets && (
        <div className="m-fade">
        <label className="field-label">Active set</label>
        <select
          className="input"
          value={setId}
          onChange={(e) => {
            setSetId(e.target.value);
            void saveSettings({ activeQuickReplySetId: e.target.value });
          }}
        >
          {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>

        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={creating} onClick={() => void newSet()}>New Set</button>
          {current && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => {
              const r: QuickReply = {
                id: `qr-${Date.now()}`,
                label: 'New',
                message: '',
                autoSend: false,
              };
              update({ ...current, replies: [...current.replies, r] }, true);
            }}>+ Reply</button>
          )}
        </div>

        {!current && <p className="t-caption" style={{ marginTop: 12 }}>No sets yet. Create one to add replies.</p>}
        {current && !current.replies.length && <p className="t-caption" style={{ marginTop: 12 }}>This set has no replies yet.</p>}
        {current?.replies.map((r, i) => (
          <div key={r.id} className="panel m-rise" style={{ padding: 12, marginTop: 12 }}>
            <label className="field-label">Label</label>
            <input className="input" value={r.label} onChange={(e) => patchReply(i, { label: e.target.value })} />
            <label className="field-label" style={{ marginTop: 8 }}>Message / command</label>
            <textarea className="textarea" rows={2} value={r.message}
              onChange={(e) => patchReply(i, { message: e.target.value })} />
            <label className="fmt-check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={r.autoSend}
                onChange={(e) => patchReply(i, { autoSend: e.target.checked })} />
              <span>Auto-send</span>
            </label>
            <button type="button" className="btn btn-ghost btn-sm btn-danger" style={{ marginTop: 8 }}
              onClick={async () => {
                if (!await confirm({ title: `Remove \u201c${r.label || 'this reply'}\u201d?`, confirmLabel: 'Remove', danger: true })) return;
                update({ ...current, replies: current.replies.filter((x) => x.id !== r.id) }, true);
              }}>
              Remove
            </button>
          </div>
        ))}
        </div>
        )}
      </div>
    </>
  );
}
