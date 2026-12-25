/**
 * Editing a message where it stands: same font, size, width and colours, at its
 * full length. A copy of the words behind the box sets the height and carries
 * the colours, so the box grows as you type and nothing jumps. Dragging the
 * corner sets a height by hand; the text then scrolls inside it.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Tag } from 'lucide-react';
import type { MessageStyleSettings } from '@shared/types';
import { ensureForcedMessageStyle } from '@shared/engine/messageStyle';
import { useApp } from '../store';
import { GlobeLoader } from './GlobeLoader';
import { SoftReveal } from './SoftReveal';

export function MessageEditor({ value, onChange, onSave, onCancel, onTag, saving = false, error = '' }: {
  value: string; onChange: (s: string) => void; onSave: () => void; onCancel: () => void; onTag: () => void;
  saving?: boolean; error?: string;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const style = useApp((s) => s.settings?.messageStyle);
  const colors = useMemo(() => {
    const rules = ensureForcedMessageStyle(style as MessageStyleSettings | undefined).rules;
    const of = (id: string) => rules.find((r) => r.id === id)?.color;
    return { action: of('style-action'), thought: of('style-thought'), dialogue: of('style-dialogue') };
  }, [style]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="msg-editor" onClick={(e) => e.stopPropagation()}>
      <div className="msg-editor-box">
        <div className="fmt-msg t-body-lg msg-editor-ink" aria-hidden="true" style={{ color: colors.dialogue }}>
          {value.split(/(\*[^*]+\*|(?<!\w)_[^_]+_(?!\w))/g).map((s, i) => (i % 2
            ? <span key={i} style={{ color: s[0] === '*' ? colors.action : colors.thought }}>{s}</span> : s))}{'\n'}
        </div>
        <textarea ref={box} className="fmt-msg t-body-lg" aria-label="Edit message" value={value} spellCheck readOnly={saving}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSave(); }
            if (e.key === 'Escape') { e.nativeEvent.stopPropagation(); if (!saving) onCancel(); }
          }} />
      </div>
      <SoftReveal show={!!error}>
        <p className="t-caption chat-save-state is-danger" role="alert" style={{ padding: '6px 13px 0' }}>{error}</p>
      </SoftReveal>
      <div className="msg-editor-foot">
        <button type="button" className="btn btn-primary btn-sm" onClick={onSave} disabled={saving} title="Ctrl+Enter">
          <span className="m-stack">
            <span data-off={saving ? true : undefined}>Save</span>
            <span data-off={saving ? undefined : true}><GlobeLoader size={13} title="Saving" /></span>
          </span>
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} disabled={saving} title="Esc">Cancel</button>
        <button type="button" className="btn btn-secondary btn-sm msg-editor-tag" onClick={onTag} title="Tell the assistant what to change"><Tag size={14} /> Tag</button>
      </div>
    </div>
  );
}
