import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const state = vi.hoisted(() => ({ keys: ['text.openrouter.apiKey'] }));
vi.mock('../store', () => ({ useApp: () => ({ settings: { embedding: { provider: 'disabled', model: '' } },
  secretKeys: state.keys, saveSettings: vi.fn(), loadAll: vi.fn(), setDrawer: vi.fn() }) }));
vi.mock('../api', () => ({ api: {} }));
vi.mock('./ConfirmDialog', () => ({ useConfirm: () => vi.fn() }));
import { EmbeddingSettings } from './EmbeddingSettings';
beforeEach(() => { state.keys = ['text.openrouter.apiKey']; });
describe('embedding connection UI', () => {
  it('uses the existing connection without a duplicate credential form', () => {
    const html = renderToStaticMarkup(<EmbeddingSettings />);
    expect(html).toContain('Uses your saved OpenRouter API key.');
    expect(html).not.toContain('type="password"'); expect(html).not.toContain('Save key');
    expect(html).not.toContain('Cost #');
  });
  it('directs missing credentials to the existing API connection', () => {
    state.keys = [];
    const html = renderToStaticMarkup(<EmbeddingSettings />);
    expect(html).toContain('Open API connection'); expect(html).not.toContain('type="password"');
  });
});
