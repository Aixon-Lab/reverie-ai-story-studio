// @vitest-environment happy-dom
// The chat page over an in-memory API: mounting, a failed load and a failed send.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ getChat: vi.fn(), postMessage: vi.fn() }));
vi.mock('../api', () => {
  const quiet = (): any => new Proxy({}, {
    get: (_t, key: string) => {
      if (key === 'then') return undefined;
      if (key in calls) return (calls as any)[key];
      if (key === 'brain' || key === 'world' || key === 'phone') return quiet();
      return () => Promise.resolve(key.startsWith('list') ? [] : null);
    },
  });
  class ApiError extends Error {}
  return { api: quiet(), streamGenerate: vi.fn(() => () => {}), ApiError };
});
vi.mock('../components/MicDictateButton', () => ({ MicDictateButton: () => null }));
import { ChatPage } from './ChatPage';
import { ConfirmProvider } from '../components/ConfirmDialog';

let root: Root;
let host: HTMLDivElement;
let go: (to: string) => void;

const chat = (id: string) => ({
  meta: { id, title: `Scene ${id}` },
  messages: [{ id: `${id}-m1`, ts: 0, controlledBy: 'human', text: `Line in ${id}`, hiddenFromPrompt: false, speaker: { type: 'user', displayName: 'You' } }],
});

function Nav() {
  go = useNavigate();
  return null;
}

beforeEach(() => {
  vi.resetAllMocks();
  (HTMLElement.prototype as any).animate = undefined;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  calls.getChat.mockImplementation((id: string) => Promise.resolve(chat(id)));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function mount() {
  await act(async () => root.render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/chat/a']}>
        <Nav />
        <Routes><Route path="/chat/:chatId" element={<ChatPage />} /></Routes>
      </MemoryRouter>
    </ConfirmProvider>,
  ));
}

const box = () => host.querySelector<HTMLTextAreaElement>('.composer-textarea');
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

async function type(text: string) {
  const el = box()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('ChatPage', () => {
  it('opens a chat and shows its messages', async () => {
    await mount();
    expect(host.textContent).toContain('Line in a');
    expect(box()).not.toBeNull();
  });

  it('shows Retry, never an empty chat, when a chat cannot be read, even one opened before', async () => {
    await mount();
    calls.getChat.mockRejectedValue(new Error('disk offline'));
    await act(async () => go('/chat/b'));
    await act(async () => go('/chat/a'));
    expect(host.textContent).toContain('disk offline');
    expect(box()).toBeNull();
    calls.getChat.mockImplementation((id: string) => Promise.resolve(chat(id)));
    await act(async () => button('Retry')!.click());
    expect(host.textContent).toContain('Line in a');
  });

  it('keeps the typed message when it cannot be sent', async () => {
    calls.postMessage.mockRejectedValue(new Error('no connection'));
    await mount();
    await type('Do not lose me');
    await act(async () => button('Send')!.click());
    expect(box()!.value).toBe('Do not lose me');
    expect(box()!.disabled).toBe(false);
    expect(host.textContent).toContain('Message not sent');
  });
});
