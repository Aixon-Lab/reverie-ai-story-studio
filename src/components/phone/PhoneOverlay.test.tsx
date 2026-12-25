// @vitest-environment happy-dom
// Exercise the real phone UI with an in-memory API; never contact the app server.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyPhone, viewPhone, type PhoneView } from '../../../shared/phone';

const phoneApi = vi.hoisted(() => ({
  get: vi.fn(), init: vi.fn(), text: vi.fn(), dm: vi.fn(), post: vi.fn(),
  read: vi.fn(), comment: vi.fn(), relation: vi.fn(), account: vi.fn(), settings: vi.fn(), reset: vi.fn(), describe: vi.fn(),
}));
vi.mock('../../api', () => ({ api: { phone: phoneApi } }));
vi.mock('../../store', () => ({ useApp: () => ({ settings: {}, secretKeys: [], saveSettings: vi.fn() }) }));
import { PhoneOverlay } from './PhoneOverlay';

let root: Root;
let host: HTMLDivElement;
let phone: PhoneView;
const imageId = '00000000-0000-0000-0000-000000000001';

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  localStorage.clear();
  // No Web Animations: exit transitions finish at once, so assertions see the settled page.
  (HTMLElement.prototype as any).animate = undefined;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  phone = viewPhone(emptyPhone('qa-chat', { name: 'Alex', appearance: '' }, Date.now()), Date.now());
  phone.contacts = [{ id: 'sam', name: 'Sam', characterId: 'sam-card' }];
  phone.gram.account.handle = 'alex.qa';
  phone.gallery = [{ imageId, text: 'Coffee at the pier', at: phone.now }];
  phone.threads = [{ id: 'qa-thread', app: 'messages', members: ['sam'], readUpTo: 1,
    messages: [{ id: 'hello', from: 'me', text: 'Hello', at: phone.now }] }];
  phoneApi.get.mockResolvedValue(phone);
  phoneApi.init.mockResolvedValue(phone);
  phoneApi.read.mockResolvedValue(phone);
  phoneApi.post.mockResolvedValue(phone);
  phoneApi.text.mockResolvedValue(phone);
  phoneApi.reset.mockResolvedValue(null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function mount(chatId = 'qa-chat') {
  await act(async () => root.render(<PhoneOverlay key={chatId} chatId={chatId} chatTitle="Synthetic scene"
    avatars={{ __persona__: '/qa-owner.png', 'sam-card': '/qa-sam.png' }} onClose={() => undefined} />));
}

function button(text: string) {
  const found = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === text || b.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

async function click(target: Element) {
  await act(async () => target.dispatchEvent(new MouseEvent('click', { bubbles: true })));
}

async function fill(value: string) {
  const input = host.querySelector('input:not([type]), input[type="text"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openThread() {
  await click(button('Messages'));
  await click(host.querySelector('.ph-row')!);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('phone interactions', () => {
  it('preselects the contact and uses the send response to open the new thread', async () => {
    phone.threads = [];
    await mount();
    await click(button('Contacts'));
    await click(button('Sam'));
    expect(host.querySelector('.ph-pick.is-on')?.textContent).toContain('Sam');
    const sent = structuredClone(phone);
    sent.threads = [{ id: 'new-thread', app: 'messages', members: ['sam'], readUpTo: 1,
      messages: [{ id: 'sent', from: 'me', text: 'See you soon', at: phone.now }] }];
    phoneApi.text.mockResolvedValue(sent);
    await fill('See you soon');
    await click(host.querySelector('[aria-label="Send"]')!);
    expect(phoneApi.text).toHaveBeenCalledWith('qa-chat', { to: ['sam'], text: 'See you soon' });
    expect(phoneApi.get).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.ph-bubbles')?.textContent).toContain('See you soon');
  });

  it('keeps the selected gallery image when posting from Photos', async () => {
    await mount();
    await click(button('Photos'));
    await click(host.querySelector('.ph-gallery-grid button')!);
    await click(button('Post to Gram'));
    expect(host.querySelector('.ph-create-photo img')?.getAttribute('src')).toBe(`/api/images/${imageId}.png`);
    expect(host.querySelector('.ph-sheet')).toBeNull();
    await click(button('Share'));
    expect(phoneApi.post).toHaveBeenCalledWith('qa-chat', { caption: '', photo: { kind: 'gallery', imageId } });
  });

  it('retains a failed text draft and lets the owner retry', async () => {
    await mount();
    await openThread();
    phoneApi.text.mockRejectedValueOnce(new Error('Connection lost'));
    await fill('Keep this draft');
    await click(host.querySelector('[aria-label="Send"]')!);
    expect(host.querySelector('input')?.value).toBe('Keep this draft');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Connection lost');
    await click(host.querySelector('[aria-label="Send"]')!);
    expect(phoneApi.text).toHaveBeenCalledTimes(2);
    expect(host.querySelector('input')?.value).toBe('');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('retains a failed photo so it can be retried without selecting it again', async () => {
    await mount();
    await openThread();
    phoneApi.text.mockRejectedValueOnce(new Error('Connection lost'));
    await click(host.querySelector('[aria-label="Photo"]')!);
    await click(button('From Photos'));
    await click(host.querySelector('.ph-gallery-grid button')!);
    expect(host.textContent).toContain('Photo not sent.');
    await click(button('Retry'));
    expect(phoneApi.text).toHaveBeenCalledTimes(2);
    expect(phoneApi.text.mock.calls[1][1].photo).toEqual({ kind: 'gallery', imageId });
    expect(host.querySelector('.ph-photo-retry')).toBeNull();
  });

  it('keeps a failed Gram comment draft until posting succeeds', async () => {
    phone.gram.posts = [{ id: 'qa-post', author: 'me', imageId, imageText: 'Coffee at the pier',
      caption: 'Morning', at: phone.now, likes: 0, likedBy: [], viewedBy: [], comments: [] }];
    phoneApi.comment.mockRejectedValueOnce(new Error('Comment failed')).mockResolvedValue(phone);
    await mount();
    await click(button('Gram'));
    await click(host.querySelector('[aria-label="Comments"]')!);
    await fill('See you there');
    await click(button('Post'));
    expect(host.querySelector('input')?.value).toBe('See you there');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Comment failed');
    await click(button('Post'));
    expect(phoneApi.comment).toHaveBeenCalledTimes(2);
    expect(host.querySelector('input')?.value).toBe('');
  });

  it('never carries a new message draft over to another recipient', async () => {
    phone.contacts.push({ id: 'kim', name: 'Kim' });
    phone.threads = [];
    await mount();
    await click(button('Contacts'));
    await click(button('Sam'));
    await fill('Only for Sam');
    await click(button('Home'));
    await click(button('Contacts'));
    await click([...host.querySelectorAll('.ph-row')].find((r) => r.textContent!.includes('Kim'))!);
    expect(host.querySelector('input')?.value).toBe('');
  });

  it('does not offer sent words again on a thread reopened while they were sending', async () => {
    await mount();
    await openThread();
    const pending = deferred<PhoneView>();
    phoneApi.text.mockReturnValueOnce(pending.promise);
    await fill('Sent once');
    await click(host.querySelector('[aria-label="Send"]')!);
    await click(button('Back'));
    await click(host.querySelector('.ph-row')!);
    await act(async () => pending.resolve(phone));
    expect(host.querySelector('input')?.value).toBe('');
  });

  it('blocks duplicate sends while the first request is pending', async () => {
    await mount();
    await openThread();
    const pending = deferred<PhoneView>();
    phoneApi.text.mockReturnValueOnce(pending.promise);
    await fill('Only once');
    const send = host.querySelector('[aria-label="Send"]')!;
    await act(async () => {
      send.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      send.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(phoneApi.text).toHaveBeenCalledTimes(1);
    expect(host.querySelector('input')?.disabled).toBe(true);
    await act(async () => pending.resolve(phone));
  });

  it('does not overwrite a send result with an older polling response', async () => {
    await mount();
    await openThread();
    const oldPoll = deferred<PhoneView>();
    phoneApi.get.mockReturnValueOnce(oldPoll.promise);
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    const sent = structuredClone(phone);
    sent.threads[0].messages.push({ id: 'new', from: 'me', text: 'New message', at: phone.now });
    sent.threads[0].readUpTo = 2;
    phoneApi.text.mockResolvedValueOnce(sent);
    await fill('New message');
    await click(host.querySelector('[aria-label="Send"]')!);
    await act(async () => oldPoll.resolve(phone));
    expect(host.querySelector('.ph-bubbles')?.textContent).toContain('New message');
  });

  it('shows a load error and allows retry rather than spinning forever', async () => {
    phoneApi.get.mockRejectedValueOnce(new Error('Server unavailable'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Server unavailable');
    await click(button('Try again'));
    expect(host.querySelector('.ph-home')).not.toBeNull();
  });

  it('keeps a newly set-up phone when an older uninitialized poll finishes', async () => {
    phoneApi.get.mockResolvedValueOnce(null);
    await mount();
    const oldPoll = deferred<PhoneView | null>();
    phoneApi.get.mockReturnValueOnce(oldPoll.promise);
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    await click(button('Set up phone'));
    await act(async () => oldPoll.resolve(null));
    expect(host.querySelector('.ph-home')).not.toBeNull();
  });

  it('keeps the phone after a failed reset and opens setup after a successful reset', async () => {
    await mount();
    await click(button('Settings'));
    await click(button('Reset this phone'));
    phoneApi.reset.mockRejectedValueOnce(new Error('Reset failed'));
    await click(button('Erase phone'));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Reset failed');
    expect(host.querySelector('.ph-settings')).not.toBeNull();
    await click(button('Erase phone'));
    expect(phoneApi.reset).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.ph-setup')).not.toBeNull();
  });

  it('starts a fresh phone when the conversation changes and ignores an old request', async () => {
    await mount();
    const oldPoll = deferred<PhoneView>();
    phoneApi.get.mockReturnValueOnce(oldPoll.promise);
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    await click(button('Contacts'));
    const other = viewPhone(emptyPhone('other-chat', { name: 'Morgan', appearance: '' }, phone.now), phone.now);
    phoneApi.get.mockResolvedValue(other);
    await mount('other-chat');
    await act(async () => oldPoll.resolve(phone));
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Morgan phone');
    expect(host.querySelector('.ph-home')).not.toBeNull();
    expect(host.textContent).not.toContain('Sam');
  });

  it('describes a photo: idea, full words, the owner\'s edit, then sends exactly that', async () => {
    phoneApi.describe.mockResolvedValue({ text: 'Alex on the pier at dusk. Two coffees.' });
    const type = async (id: string, value: string) => {
      const box = host.querySelector<HTMLTextAreaElement>(id)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await mount();
    await openThread();
    await click(host.querySelector('[aria-label="Photo"]')!);
    await click([...host.querySelectorAll('.ph-sheet-menu button')].find((b) => b.textContent!.includes('Describe a photo'))!);
    await type('#ph-idea', 'me on the pier');
    await click(button('Write the photo'));
    expect(phoneApi.describe).toHaveBeenCalledWith('qa-chat', 'me on the pier');
    expect(phoneApi.text).not.toHaveBeenCalled();
    await type('#ph-words', 'Alex on the pier at dusk. Three coffees.');
    await click(button('Use photo'));
    expect(phoneApi.text.mock.calls[0][1]).toMatchObject({ photo: { kind: 'described', text: 'Alex on the pier at dusk. Three coffees.' } });
  });

  it('keeps the idea when the model fails, and lets the owner use their own words', async () => {
    phoneApi.describe.mockRejectedValue(new Error('No text model.'));
    await mount();
    await openThread();
    await click(host.querySelector('[aria-label="Photo"]')!);
    await click([...host.querySelectorAll('.ph-sheet-menu button')].find((b) => b.textContent!.includes('Describe a photo'))!);
    const box = host.querySelector<HTMLTextAreaElement>('#ph-idea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'my cat on the sill');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('Write the photo'));
    expect(host.textContent).toContain('No text model.');
    await click(button('Use my words as they are'));
    expect(phoneApi.text.mock.calls[0][1]).toMatchObject({ photo: { kind: 'described', text: 'my cat on the sill' } });
  });
});
