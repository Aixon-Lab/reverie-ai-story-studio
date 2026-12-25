import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ settings: {} as any, fail: false }));
vi.mock('./api', () => ({
  api: {
    saveSettings: vi.fn(async (patch: any) => {
      await new Promise((r) => setTimeout(r, 5));
      if (server.fail) { server.fail = false; throw new Error('offline'); }
      server.settings = { ...server.settings, ...patch };
      return { ...server.settings };
    }),
  },
}));

import { useApp } from './store';

const save = () => useApp.getState().saveSettings;

beforeEach(() => {
  server.settings = { textConnection: { provider: 'openrouter', model: 'a', baseUrl: '' } };
  server.fail = false;
  useApp.setState({ settings: { ...server.settings }, settingsError: null });
});

describe('saveSettings', () => {
  it('builds each patch from the save before it, so neither is undone', async () => {
    await Promise.all([
      save()((s) => ({ textConnection: { ...s.textConnection, model: 'b' } })),
      save()((s) => ({ textConnection: { ...s.textConnection, baseUrl: 'http://x' } })),
    ]);
    expect(useApp.getState().settings!.textConnection).toMatchObject({ model: 'b', baseUrl: 'http://x' });
  });

  it('rejects a failed save, reports it, and still runs the next one', async () => {
    server.fail = true;
    const first = save()({ activePresetId: 'p' });
    const second = save()({ activePersonaId: 'q' });
    await expect(first).rejects.toThrow('offline');
    await second;
    expect(useApp.getState().settings!.activePersonaId).toBe('q');
    expect(useApp.getState().settingsError?.keys).toEqual(['activePresetId']);
    await useApp.getState().retrySettings();
    expect(useApp.getState().settingsError).toBeNull();
    expect(useApp.getState().settings!.activePresetId).toBe('p');
  });

  it('never lets a retry overwrite something saved after the failure', async () => {
    server.fail = true;
    await expect(save()({ activePresetId: 'old' })).rejects.toThrow();
    const newer = save()({ activePresetId: 'new' });
    await Promise.all([newer, useApp.getState().retrySettings()]);
    expect(useApp.getState().settings!.activePresetId).toBe('new');
  });
});
