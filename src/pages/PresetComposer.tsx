/** Preset Composer — the full ST Prompt Manager, visual: drag-reorder, toggle, edit, add, samplers, utility prompts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder } from 'framer-motion';
import type { Preset, PresetPrompt, PromptOrderEntry } from '@shared/types';
import { api } from '../api';
import { useApp } from '../store';
import { SamplerControls } from '../components/SamplerControls';
import { useConfirm } from '../components/ConfirmDialog';
import { PageLoader } from '../components/GlobeLoader';
import { SoftReveal } from '../components/SoftReveal';
import { AsyncButton, StatusPill, useStatus } from '../components/pageKit';
import { MS, spring } from '../lib/motion';

type Removed = { presetId: string; prompt: PresetPrompt; order: PromptOrderEntry; index: number };

export function PresetComposer() {
  const { presets, settings, setPresets, setActivePresetId } = useApp();
  const patchStore = useApp((s) => s.patchActivePreset);
  const preset = useApp((s) => s.activePreset());
  const confirm = useConfirm();
  const [editingId, setEditingId] = useState<string | null>(null);
  const toast = useStatus();
  const [removed, setRemoved] = useState<Removed | null>(null);
  /** Presets edited in memory and not yet written. */
  const dirty = useRef(new Set<string>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const editor = useRef<HTMLDivElement>(null);

  /** Writes one preset. Saves run in order, and a reply never overwrites newer typing. */
  function save(id: string, note = 'Saved') {
    dirty.current.delete(id);
    queue.current = queue.current.then(async () => {
      const snapshot = useApp.getState().presets.find((p) => p.id === id);
      if (!snapshot) return;
      try {
        const saved = await api.updatePreset(id, snapshot);
        const now = useApp.getState().presets;
        if (now.find((p) => p.id === id) === snapshot) setPresets(now.map((p) => (p.id === id ? saved : p)));
        if (note) toast.flash(note);
      } catch (err: any) {
        dirty.current.add(id);
        toast.fail(`Could not save: ${err?.message ?? 'unknown error'}`);
      }
    });
    return queue.current;
  }
  const flush = useRef(() => {});
  flush.current = () => { for (const id of [...dirty.current]) void save(id); };
  // Leaving the page keeps the last edit.
  useEffect(() => () => flush.current(), []);

  useEffect(() => {
    if (!editingId) return;
    // After the reveal has its height, so there is something to scroll to.
    const t = window.setTimeout(() => editor.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), MS.quick);
    return () => window.clearTimeout(t);
  }, [editingId]);

  const orderedPrompts = useMemo(() => {
    if (!preset) return [];
    return preset.prompt_order
      .map((o) => ({ order: o, prompt: preset.prompts.find((p) => p.identifier === o.identifier) }))
      .filter((x): x is { order: PromptOrderEntry; prompt: PresetPrompt } => !!x.prompt);
  }, [preset]);

  const pill = <StatusPill text={toast.text} error={toast.error} onDismiss={toast.clear} />;

  async function importPreset(f: File) {
    try {
      const imported = await api.importPreset(f.name, JSON.parse(await f.text()));
      setPresets([...useApp.getState().presets, imported]);
      await setActivePresetId(imported.id);
      toast.flash('Imported');
    } catch (err: any) { toast.fail(`Import failed: ${err.message}`); }
  }
  const importButton = (
    <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
      Import
      <input type="file" accept=".json" style={{ display: 'none' }} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void importPreset(f);
      }} />
    </label>
  );

  if (!settings) return <PageLoader label="Opening the preset…" />;
  if (!preset) {
    return (
      <div className="page-scroll preset-page">
        <div className="preset-page-inner page-missing m-fade">
          <p className="t-heading">No presets yet</p>
          <p className="t-caption">Import a preset file to start composing.</p>
          <div className="btn-row">{importButton}</div>
        </div>
        {pill}
      </div>
    );
  }

  function patch(partial: Partial<Preset>) {
    dirty.current.add(preset!.id);
    patchStore(partial);
  }

  function commitNow() {
    return dirty.current.has(preset!.id) ? save(preset!.id) : undefined;
  }

  function setOrder(newOrder: PromptOrderEntry[]) {
    patch({ prompt_order: newOrder });
  }

  function toggle(identifier: string) {
    patch({
      prompt_order: preset!.prompt_order.map((o) =>
        o.identifier === identifier ? { ...o, enabled: !o.enabled } : o),
    });
    void commitNow();
  }

  function updatePrompt(identifier: string, up: Partial<PresetPrompt>) {
    patch({ prompts: preset!.prompts.map((p) => (p.identifier === identifier ? { ...p, ...up } : p)) });
  }

  function addPrompt() {
    const id = `custom-${Date.now().toString(36)}`;
    patch({
      prompts: [...preset!.prompts, { identifier: id, name: 'New Prompt', role: 'system', content: '', system_prompt: false, marker: false }],
      prompt_order: [...preset!.prompt_order, { identifier: id, enabled: true }],
    });
    setEditingId(id);
  }

  function removePrompt(identifier: string) {
    const prompt = preset!.prompts.find((p) => p.identifier === identifier);
    const index = preset!.prompt_order.findIndex((o) => o.identifier === identifier);
    if (prompt && index >= 0) setRemoved({ presetId: preset!.id, prompt, order: preset!.prompt_order[index], index });
    if (editingId === identifier) setEditingId(null);
    patch({
      prompts: preset!.prompts.filter((p) => p.identifier !== identifier),
      prompt_order: preset!.prompt_order.filter((o) => o.identifier !== identifier),
    });
    void commitNow();
  }

  function undoRemove() {
    if (!removed || removed.presetId !== preset!.id) return;
    const order = preset!.prompt_order.slice();
    order.splice(removed.index, 0, removed.order);
    patch({ prompts: [...preset!.prompts, removed.prompt], prompt_order: order });
    setRemoved(null);
    void commitNow();
  }

  async function duplicatePreset() {
    const copy = { ...preset!, id: `${preset!.id}-copy-${Date.now().toString(36)}`, name: `${preset!.name} (copy)` };
    try {
      const saved = await api.updatePreset(copy.id, copy);
      setPresets([...useApp.getState().presets, saved]);
      await setActivePresetId(saved.id);
      toast.flash('Duplicated');
    } catch (err: any) {
      toast.fail(`Could not duplicate: ${err?.message ?? 'unknown error'}`);
    }
  }

  async function deletePreset() {
    if (presets.length <= 1) {
      toast.fail('Keep at least one preset.');
      return;
    }
    const ok = await confirm({
      title: `Delete preset “${preset!.name}”?`,
      body: 'This cannot be undone.',
      confirmLabel: 'Delete preset',
      danger: true,
    });
    if (!ok) return;
    try {
      dirty.current.delete(preset!.id);
      await queue.current;
      await api.deletePreset(preset!.id);
      const next = presets.filter((p) => p.id !== preset!.id);
      setPresets(next);
      await setActivePresetId(next[0].id);
      toast.flash('Deleted');
    } catch (err: any) {
      toast.fail(err.message ?? 'Delete failed');
    }
  }

  return (
    <div className="page-scroll preset-page">
      <div className="preset-page-inner">
        <header className="preset-head">
          <h1 className="t-display-md">Presets</h1>
          <label className="field-label">Active preset<select className="input" value={settings.activePresetId}
            onChange={(e) => {
              flush.current();
              setEditingId(null);
              setRemoved(null);
              setActivePresetId(e.target.value).catch((err: any) => toast.fail(err?.message ?? 'Could not switch preset.'));
            }}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <label className="field-label">Name<input className="input" value={preset.name}
            onChange={(e) => patch({ name: e.target.value })} onBlur={commitNow} /></label>
          <div className="preset-head-actions">
          {importButton}
          <a className="btn btn-secondary btn-sm" href={`/api/presets/${preset.id}/export.json`}>Export</a>
          <AsyncButton className="btn btn-secondary btn-sm" busyLabel="Copying…" onClick={duplicatePreset}>Duplicate</AsyncButton>
          <button
            className="btn btn-ghost btn-sm btn-danger"
            onClick={() => void deletePreset()}
            disabled={presets.length <= 1}
            title={presets.length <= 1 ? 'Keep at least one preset' : 'Delete this preset'}
          >
            Delete
          </button>
          </div>
        </header>

        <div className="preset-layout">
          {/* Prompt order */}
          <section className="panel">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
              <div>
                <h2 className="t-heading">Prompt Order</h2>
                <p className="t-caption" style={{ marginTop: 3 }}>Drag to reorder, click a name to edit</p>
              </div>
              <span style={{ flex: 1 }} />
              <button className="btn btn-secondary btn-sm" onClick={addPrompt}>+ Add Prompt</button>
            </div>
            <SoftReveal show={!!removed && removed.presetId === preset.id}>
              <div className="page-note" role="status">
                <span className="t-caption">Removed “{removed?.prompt.name}”.</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={undoRemove}>Undo</button>
              </div>
            </SoftReveal>
            <Reorder.Group key={preset.id} axis="y" as="div" values={orderedPrompts.map((x) => x.order.identifier)}
              onReorder={(ids: string[]) => setOrder(ids.map((id) => preset.prompt_order.find((o) => o.identifier === id)!))}>
              <AnimatePresence initial={false}>
              {orderedPrompts.map(({ order, prompt }) => (
                <Reorder.Item key={order.identifier} value={order.identifier} as="div"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: order.enabled ? 1 : 0.45, height: 'auto' }}
                  exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
                  transition={spring.base}
                  onDragEnd={() => commitNow()}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px',
                    borderBottom: '1px solid var(--hairline)', background: 'var(--surface-0)',
                    cursor: 'grab', overflow: 'hidden',
                  }}>
                  <span className="t-caption" style={{ cursor: 'grab', userSelect: 'none' }}>⋮⋮</span>
                  <button
                    onClick={() => setEditingId(editingId === prompt.identifier ? null : prompt.identifier)}
                    style={{ background: 'none', border: 'none', color: 'var(--ink)', cursor: 'pointer', textAlign: 'left', flex: 1 }}>
                    <span className="t-label">{prompt.name}</span>
                    <span className="t-caption" style={{ marginLeft: 8 }}>
                      {prompt.marker ? 'Marker — filled by the engine' : `${prompt.role ?? 'system'}${prompt.content ? ` · ${prompt.content.length} chars` : ''}`}
                    </span>
                  </button>
                  {!prompt.marker && !prompt.identifier.match(/^(main|nsfw|jailbreak|enhanceDefinitions)$/) && (
                    <button className="btn btn-ghost btn-sm btn-danger" style={{ height: 32, padding: '0 12px' }}
                      onClick={() => removePrompt(prompt.identifier)}>Remove</button>
                  )}
                  <button type="button" className={`chip preset-toggle ${order.enabled ? 'active' : ''}`} style={{ height: 22 }}
                    aria-pressed={order.enabled} aria-label={`${prompt.name} enabled`}
                    onClick={() => toggle(order.identifier)}>
                    {order.enabled ? 'On' : 'Off'}
                  </button>
                </Reorder.Item>
              ))}
              </AnimatePresence>
            </Reorder.Group>

            <SoftReveal show={!!preset.prompts.find((x) => x.identifier === editingId && !x.marker)}>
            {(() => {
              const p = preset.prompts.find((x) => x.identifier === editingId);
              if (!p || p.marker) return null;
              return (
                <div ref={editor} key={p.identifier} className="m-fade"
                  onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node) && dirty.current.has(preset.id)) void commitNow(); }}
                  style={{ marginTop: 18, padding: 18, border: '1px solid var(--hairline-strong)', borderRadius: 'var(--r-input)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 14, marginBottom: 12 }}>
                    <div>
                      <label className="field-label">Name</label>
                      <input className="input" value={p.name} onChange={(e) => updatePrompt(p.identifier, { name: e.target.value })} />
                    </div>
                    <div>
                      <label className="field-label">Role</label>
                      <select className="input" value={p.role ?? 'system'}
                        onChange={(e) => updatePrompt(p.identifier, { role: e.target.value as PresetPrompt['role'] })}>
                        <option value="system">System</option>
                        <option value="user">User</option>
                        <option value="assistant">Assistant</option>
                      </select>
                    </div>
                  </div>
                  <label className="field-label">Content (macros like {'{{char}}'} and {'{{user}}'} work here)</label>
                  <textarea className="textarea" rows={6} value={p.content ?? ''}
                    onChange={(e) => updatePrompt(p.identifier, { content: e.target.value })} />
                  <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => { flush.current(); setEditingId(null); }}>Close</button>
                    <button className="btn btn-primary btn-sm" onClick={() => { void commitNow(); setEditingId(null); }}>Save</button>
                  </div>
                </div>
              );
            })()}
            </SoftReveal>
          </section>

          {/* Right column: samplers + utility prompts */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
            <section className="panel">
              <h2 className="t-heading" style={{ marginBottom: 16 }}>Generation</h2>
              <SamplerControls />
            </section>
            <section className="panel">
              <h2 className="t-heading" style={{ marginBottom: 6 }}>Utility Prompts</h2>
              <p className="t-caption" style={{ marginBottom: 14 }}>The connective tissue — group nudge, impersonation, chat headers.</p>
              {(Object.entries(preset.utility_prompts) as [keyof Preset['utility_prompts'], string][]).map(([key, value]) => (
                <div key={key} style={{ marginBottom: 12 }}>
                  <label className="field-label">{key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</label>
                  <textarea className="textarea" rows={value.length > 60 ? 2 : 1} style={{ minHeight: 34 }} value={value}
                    onChange={(e) => patch({ utility_prompts: { ...preset.utility_prompts, [key]: e.target.value } })}
                    onBlur={commitNow} />
                </div>
              ))}
            </section>
          </div>
        </div>
      </div>
      {pill}
    </div>
  );
}
