/** Image prompt fallback card — white raised surface with the prompt + copy button. */
import { useState } from 'react';

export function PromptCard({ prompt }: { prompt: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <div
      style={{
        background: 'var(--surface-raised)',
        color: 'var(--ink-inverse)',
        borderRadius: 'var(--r-card)',
        padding: 26,
      }}
    >
      <p style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 14, whiteSpace: 'pre-wrap' }}>{prompt}</p>
      <button
        className="btn btn-sm"
        style={{ background: 'var(--ink-inverse)', color: 'var(--ink)' }}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(prompt);
            setState('copied');
          } catch {
            setState('failed');
          }
          setTimeout(() => setState('idle'), 2500);
        }}
      >
        <span className="m-stack" aria-live="polite">
          <span data-off={state === 'idle' ? undefined : true}>Copy Prompt</span>
          <span data-off={state === 'copied' ? undefined : true}>Copied ✓</span>
          <span data-off={state === 'failed' ? undefined : true}>Select the text to copy</span>
        </span>
      </button>
    </div>
  );
}
