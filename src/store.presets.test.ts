import { describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as { id: string; temperature: number }[]);
vi.mock('./api', () => ({
  api: {
    updatePreset: vi.fn(async (id: string, preset: any) => {
      sent.push({ id, temperature: preset.temperature });
      await new Promise((r) => setTimeout(r, 10));
      return { ...preset };
    }),
  },
}));

import { useApp } from './store';

describe('commitActivePreset', () => {
  it('saves the last edit of a preset even after another one was chosen', async () => {
    useApp.setState({
      settings: { activePresetId: 'a' } as any,
      presets: [{ id: 'a', temperature: 1 }, { id: 'b', temperature: 1 }] as any,
    });
    const { patchActivePreset, commitActivePreset } = useApp.getState();
    patchActivePreset({ temperature: 0.5 } as any);
    const first = commitActivePreset();
    patchActivePreset({ temperature: 0.7 } as any);
    const second = commitActivePreset();
    useApp.setState({ settings: { activePresetId: 'b' } as any });
    await Promise.all([first, second]);
    expect(sent.at(-1)).toEqual({ id: 'a', temperature: 0.7 });
    expect((useApp.getState().presets[0] as any).temperature).toBe(0.7);
  });
});
