/** Connections page — deep link; day-to-day API/preset/lore edits use top-bar drawers. */
import { ChevronRight } from 'lucide-react';
import { useApp } from '../store';
import { EmbeddingSettings } from '../components/EmbeddingSettings';

const PLACES = [
  ['api', 'API', 'Provider, key and model for replies'],
  ['preset', 'Presets', 'Prompt order and samplers'],
  ['formatting', 'Format', 'System prompt, instruct and context'],
  ['worldinfo', 'Lore', 'Lorebooks and how they are scanned'],
  ['persona', 'Persona', 'Who you are playing'],
] as const;

export function Connections() {
  const { setDrawer } = useApp();
  return (
    <div className="page-scroll connections-page">
      <div className="connections-inner">
        <h1 className="t-display-md">Connections</h1>
        <p className="t-body-lg t-faint connections-lead">
          Everything the model needs, one click from any chat. Each one opens beside your conversation.
        </p>
        <div className="set-card connections-list">
          {PLACES.map(([id, label, hint]) => (
            <button key={id} type="button" className="set-row is-toggle" onClick={() => setDrawer(id)}>
              <span className="set-row-text"><b>{label}</b><span>{hint}</span></span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
        <EmbeddingSettings />
      </div>
    </div>
  );
}
