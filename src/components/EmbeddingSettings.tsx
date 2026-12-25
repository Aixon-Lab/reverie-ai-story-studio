import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { EmbeddingModel, EmbeddingProgress } from '@shared/embedding';
import { api } from '../api';
import { useApp } from '../store';
import { EmbeddingModelPicker, embeddingPrice } from './EmbeddingModelPicker';
import { useConfirm } from './ConfirmDialog';
import { SoftReveal } from './SoftReveal';

const statusLabels: Record<EmbeddingProgress['state'], string> = {
  disabled: 'Semantic search off', checking: 'Checking connection', indexing: 'Building memory index',
  ready: 'Memory index ready', blocked: 'Embedding connection needs attention',
};

export function EmbeddingSettings() {
  const { settings, saveSettings, secretKeys, loadAll, setDrawer } = useApp();
  const [models, setModels] = useState<EmbeddingModel[]>([]);
  const [progress, setProgress] = useState<EmbeddingProgress>();
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const config = settings?.embedding ?? { provider: 'disabled', model: '' };
  const enabled = config.provider === 'openrouter';
  const selected = models.find(m => m.id === config.model);
  const hasKey = secretKeys.includes('text.openrouter.apiKey');
  useEffect(() => {
    let live = true;
    api.embeddingModels().then(value => { if (live) setModels(value); })
      .catch(e => { if (live) setCatalogError(e.message); }).finally(() => { if (live) setLoading(false); });
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const value = await api.embeddingStatus(); if (live) { setProgress(value); setPollError(''); } }
      catch (e: any) { if (live) setPollError(e.message); }
      if (live) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, []);
  async function action(work: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await work(); setProgress(await api.embeddingStatus()); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function refreshModels() {
    setLoading(true); setCatalogError('');
    try { setModels(await api.embeddingModels()); }
    catch (e: any) { setCatalogError(e.message); }
    finally { setLoading(false); }
  }
  async function rebuild() {
    if (!await confirm({
      title: 'Rebuild all indexes?',
      body: 'Every chat is embedded again, which incurs fresh embedding charges.',
      confirmLabel: 'Rebuild',
    })) return;
    await action(async () => { await api.rebuildEmbeddings(); await loadAll(); });
  }
  const problem = error || pollError || progress?.error;
  return <section className="embedding-settings" aria-label="Memory embeddings">
    <div className="embedding-settings-heading">
      <h2 className="t-section">Memory embeddings</h2>
      <span className="model-metric"><ShieldCheck size={12} /> ZDR required</span>
    </div>
    <p className="t-caption" style={{ margin: '8px 0 12px' }}>Find older memories by meaning. Uses OpenRouter without running a model on your laptop.</p>
    <p className="t-caption embedding-connection-note">
      {hasKey ? 'Uses your saved OpenRouter API key.' : 'Add an OpenRouter key in the Text LLM API connection to get started.'}
      {!hasKey && <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
        setDrawer('api'); setTimeout(() => document.querySelector<HTMLInputElement>('.drawer-body input[type="password"]')?.focus(), 0);
      }}>Open API connection</button>}
    </p>
    <SoftReveal show={enabled}><div className="embedding-selected">
      <span className="t-caption">Selected model</span>
      <span className="t-label">{selected?.name ?? config.model}</span>
      {selected && <span className="model-picker-price">{embeddingPrice(selected)}</span>}
    </div></SoftReveal>
    <EmbeddingModelPicker models={models} value={enabled ? config.model : ''} loading={loading} disabled={busy}
      onChange={model => void action(async () => {
        if (enabled && model === config.model) return;
        await saveSettings({ embedding: { provider: 'openrouter', model } });
      })}
      failed={catalogError} onRefresh={() => void refreshModels()} />
    <p className="t-caption" style={{ marginTop: 10 }}>Changing models rebuilds chat indexes automatically and incurs embedding charges.</p>
    <div className="embedding-status-slot">
    {progress && <div className={`embedding-status m-fade${progress.state === 'blocked' ? ' is-blocked' : ''}`} role="status">
      <span className="t-label">{statusLabels[progress.state]}</span>
      {progress.state === 'indexing' && <>
        <progress aria-label="Current chat indexing progress" value={progress.indexedChunks} max={Math.max(1, progress.totalChunks)} />
        <span className="t-caption">{progress.indexedChunks.toLocaleString()} / {progress.totalChunks.toLocaleString()} chunks · {progress.completedChats} chats completed</span>
      </>}
      {progress.state === 'ready' && <span className="t-caption">{progress.completedChats} chats checked</span>}
    </div>}
    </div>
    <SoftReveal show={!!problem}><p className="t-caption embedding-error" role="alert">{problem}</p></SoftReveal>
    <div className="embedding-actions">
      {progress?.state === 'blocked' && <button type="button" className="btn btn-primary" disabled={busy || !enabled}
        onClick={() => void action(() => api.retryEmbeddings())}>Retry connection</button>}
      {enabled && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void action(() =>
        saveSettings({ embedding: { provider: 'disabled', model: '' } }))}>Turn off semantic search</button>}
    </div>
    <details className="embedding-details">
      <summary className="t-caption">Privacy and index maintenance</summary>
      <p className="t-caption">Only verified zero-retention routes are used. Connection or policy failures stop embeddings. Writing continues with keyword memory while semantic search is unavailable.</p>
      <p className="t-caption">The catalog does not publish comparable quality scores. <a href="https://huggingface.co/spaces/mteb/leaderboard" target="_blank" rel="noreferrer">View embedding benchmarks</a>.</p>
      <button type="button" className="btn btn-secondary" disabled={busy || !enabled} onClick={() => void rebuild()}>Rebuild all indexes</button>
      <p className="t-caption">Re-embeds every chat and incurs fresh embedding charges.</p>
    </details>
  </section>;
}
