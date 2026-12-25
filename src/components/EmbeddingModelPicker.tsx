import { useMemo, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { EmbeddingModel } from '@shared/embedding';
import { formatContext, modelRelevance } from '@shared/modelCatalog';
import { GlobeLoader } from './GlobeLoader';

export const embeddingPrice = (model: EmbeddingModel) => {
  const format = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
  if (model.pricePerMillion === null) return 'Price unavailable';
  const range = model.maxPricePerMillion != null && model.maxPricePerMillion > model.pricePerMillion
    ? `${format(model.pricePerMillion)}–${format(model.maxPricePerMillion)}` : format(model.pricePerMillion);
  return `${range} / 1M`;
};

export function EmbeddingModelPicker({ models, value, loading, disabled, failed, onChange, onRefresh }: {
  models: EmbeddingModel[]; value: string; loading: boolean; disabled: boolean; failed?: string;
  onChange: (id: string) => void; onRefresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('name');
  const [availableOnly, setAvailableOnly] = useState(true);
  const filtered = useMemo(() => models.filter(m => (!availableOnly || m.providers.length)
    && (!query.trim() || modelRelevance(m, query) > 0)).sort((a, b) => {
    const relevance = query.trim() ? modelRelevance(b, query) - modelRelevance(a, query) : 0;
    return relevance || (sort === 'cheapest' ? (a.pricePerMillion ?? Infinity) - (b.pricePerMillion ?? Infinity)
      : sort === 'context' ? b.contextTokens - a.contextTokens : 0) || a.name.localeCompare(b.name);
  }), [models, query, sort, availableOnly]);
  return <div className="model-picker embedding-model-picker">
    <div className="model-picker-toolbar">
      <input className="input" aria-label="Search embedding models" placeholder="Search embedding models…"
        value={query} onChange={e => setQuery(e.target.value)} />
      <button type="button" className="btn btn-ghost btn-sm btn-icon-only" aria-label="Refresh embedding models"
        title="Refresh catalog" disabled={disabled || loading} onClick={onRefresh}><RefreshCw size={14} /></button>
    </div>
    <div className="model-picker-controls">
      <select className="input model-picker-sort" aria-label="Sort embedding models" value={sort} onChange={e => setSort(e.target.value)}>
        <option value="name">Name</option><option value="cheapest">Lowest price</option><option value="context">Largest input</option>
      </select>
      <button type="button" className={`chip model-filter-chip${availableOnly ? ' is-active' : ''}`}
        aria-pressed={availableOnly} onClick={() => setAvailableOnly(v => !v)}><ShieldCheck size={12} /> ZDR available</button>
    </div>
    <div className="model-picker-list" role="listbox" aria-label="Embedding models" onKeyDown={e => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="option"]:not(:disabled)'));
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
      if (options[next]) { e.preventDefault(); options[next].focus(); }
    }}>
      {loading && <p className="t-caption" style={{ padding: 12 }}><GlobeLoader size={14} label="Checking models…" /></p>}
      {!loading && failed && <p className="t-caption drawer-error" role="alert" style={{ padding: 12 }}>
        Could not load the catalog. {failed}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>Retry</button>
      </p>}
      {!loading && !failed && !filtered.length && <p className="t-caption" style={{ padding: 12 }}>No matching models. Try another search or refresh the catalog.</p>}
      {!loading && filtered.map(model => <div key={model.id} className={`model-picker-row${value === model.id ? ' active' : ''}`}>
        <button type="button" role="option" aria-selected={value === model.id} className="model-picker-hit"
          disabled={disabled || !model.providers.length} onClick={() => onChange(model.id)}>
          <span className="model-picker-row-main">
            <span className="model-picker-row-text">
              <span className="t-label model-picker-name">{model.name}</span>
              <span className="t-caption embedding-model-id">{model.id}</span>
            </span>
            <span className="model-picker-metrics">
              {model.contextTokens > 0 && <span className="model-metric" title={`${model.contextTokens.toLocaleString()} input tokens`}>{formatContext(model.contextTokens)}</span>}
              <span className="model-picker-price" title="Embedding input price per million tokens on verified ZDR routes">{embeddingPrice(model)}</span>
            </span>
          </span>
          {!model.providers.length && <span className="t-caption model-picker-desc">No available ZDR endpoint</span>}
        </button>
      </div>)}
    </div>
    <p className="t-caption" style={{ marginTop: 8 }}>{filtered.length} models · USD per million input tokens</p>
  </div>;
}
