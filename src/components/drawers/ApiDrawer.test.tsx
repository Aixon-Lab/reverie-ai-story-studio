import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const state = vi.hoisted(() => ({ enabled: false, keys: ['text.openrouter.apiKey'] }));
vi.mock('../../store', () => ({ useApp: () => ({
  settings: { jevEnabled: state.enabled }, secretKeys: state.keys, saveSettings: vi.fn(),
}) }));
vi.mock('../../api', () => ({ api: {} }));
vi.mock('./DrawerHost', () => ({ DrawerHeader: () => null }));
vi.mock('../ModelPicker', () => ({ ModelPicker: () => null }));
vi.mock('../PinnedModelSwitch', () => ({ shortModelName: (name: string) => name }));
vi.mock('../EmbeddingSettings', () => ({ EmbeddingSettings: () => null }));

import { JevSettings } from './ApiDrawer';

beforeEach(() => {
  state.enabled = false;
  state.keys = ['text.openrouter.apiKey'];
});

describe('Jev settings', () => {
  it('offers one opt-in with existing credentials and explains scope and privacy', () => {
    const html = renderToStaticMarkup(<JevSettings />);
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).not.toContain('checked=""');
    expect(html).not.toContain('type="password"');
    expect(html).toContain('Uses your saved OpenRouter API key');
    expect(html).toContain('Your selected LLM still writes replies and memories.');
    expect(html).toContain('Zero data retention is required.');
    expect(html).toContain('fall back automatically');
  });

  it('requires a saved OpenRouter credential before enabling', () => {
    state.keys = ['text.openai.apiKey'];
    const html = renderToStaticMarkup(<JevSettings />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('Select OpenRouter above and save its API key');
  });

  it('always allows disabling when credentials have been removed', () => {
    state.enabled = true;
    state.keys = [];
    const html = renderToStaticMarkup(<JevSettings />);
    expect(html).toContain('checked=""');
    expect(html).not.toContain('disabled=""');
  });
});
