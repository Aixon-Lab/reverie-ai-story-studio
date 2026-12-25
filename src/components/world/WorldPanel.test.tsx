// @vitest-environment happy-dom
// The real panel against an in-memory API; never contacts the app server.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldView } from '../../../shared/world/types';

const worldApi = vi.hoisted(() => ({
  get: vi.fn(), start: vi.fn(), patch: vi.fn(), reset: vi.fn(), addDestiny: vi.fn(),
  patchDestiny: vi.fn(), removeDestiny: vi.fn(), removePerson: vi.fn(),
}));
vi.mock('../../api', () => ({ api: { world: worldApi } }));
vi.mock('../../store', () => ({ useApp: () => vi.fn() }));
import { ConfirmProvider } from '../ConfirmDialog';
import { PassTime } from './PassTime';
import { WorldPanel } from './WorldPanel';

const empty: WorldView = {
  exists: false, enabled: false, tempo: 'alive', when: '', time: '', place: '', people: [], events: [], threads: [],
  openThreads: 0, destinies: [], working: false, curtain: false,
};
const open: WorldView = {
  ...empty, exists: true, enabled: true, when: 'Day 3, evening', time: '19:40', place: 'The pier', openThreads: 2,
  people: [
    { id: 'cast:maya', characterId: 'maya', name: 'Maya', role: 'baker', here: true, met: true, appearances: 4 },
    { id: 'p1', name: 'Tomas', role: 'night porter', here: false, met: true, appearances: 1 },
  ],
  events: [{ id: 'e1', when: 'Day 3, midday', what: 'The ferry was late.', hidden: false }],
};
const lifted: WorldView = {
  ...open, curtain: true,
  people: [{ ...open.people[0], want: 'to leave town', secret: 'She sold the bakery.' }, open.people[1],
    { id: 'p2', name: 'Unseen Ines', role: 'stranger', here: false, met: false, appearances: 0 }],
  events: [{ id: 'e2', when: 'Day 3, evening', what: 'Someone cut the lights.', hidden: true, because: 'A debt came due.' }, ...open.events],
  threads: [{ id: 't1', title: 'The missing ledger', truth: 'Tomas burned it.', filled: 2, size: 6, status: 'open' }],
};
const destiny: WorldView['destinies'][number] = {
  id: 'd1', text: 'We open a shop', strength: 'bound', pace: 'steady', status: 'active', createdAt: 1,
  stage: 1, stageLabel: 'first signs', resisted: ['Maya turned down the lease.'],
};

let root: Root;
let host: HTMLDivElement;
const onView = vi.fn();
const onPromote = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  // No Web Animations: exit transitions finish at once, so assertions see the settled page.
  (HTMLElement.prototype as any).animate = undefined;
  worldApi.get.mockImplementation(async (_id: string, curtain: boolean) => (curtain ? lifted : open));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const mount = (chatId = 'one', version = 0) => act(async () => root.render(
  <ConfirmProvider>
    <WorldPanel chatId={chatId} version={version} busy={false} avatars={{}} onPromote={onPromote} onView={onView} />
  </ConfirmProvider>,
));

function button(text: string) {
  const found = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === text || b.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}
const click = (target: HTMLElement) => act(async () => target.click());
const key = (target: Element, name: string) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });

async function write(value: string) {
  const area = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

describe('World panel', () => {
  it('offers to wake a world, shows progress, then the world', async () => {
    worldApi.get.mockResolvedValue(empty);
    const birth = deferred<WorldView>();
    worldApi.start.mockReturnValue(birth.promise);
    await mount();
    expect(host.textContent).toContain('extra model calls');
    await click(button('Wake this world'));
    expect(host.querySelector('[role=status]')?.textContent).toContain('Waking this world');
    expect(host.textContent).not.toContain('Wake this world');
    await act(async () => birth.resolve(open));
    expect(host.textContent).toContain('Day 3, evening · 19:40');
    expect(worldApi.start).toHaveBeenCalledExactlyOnceWith('one');
  });

  it('picks up a birth already under way, and stops polling when it is done', async () => {
    worldApi.get.mockResolvedValueOnce({ ...empty, working: true }).mockRejectedValueOnce(new Error('offline'));
    await mount();
    expect(host.textContent).toContain('Waking this world');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(host.textContent).toContain('offline');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(host.textContent).toContain('The pier');
    expect(host.textContent).not.toContain('offline');
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(worldApi.get).toHaveBeenCalledTimes(3);
  });

  it('adds a destiny with the chosen strength and pace, keeping the words if it fails', async () => {
    await mount();
    await write('  Maya and I fall in love  ');
    await click(host.querySelector<HTMLElement>('input[value=bound]')!);
    await click(host.querySelector<HTMLElement>('input[value=slow]')!);
    worldApi.addDestiny.mockRejectedValueOnce(new Error('Could not save.'));
    await click(button('Add destiny'));
    expect(host.textContent).toContain('Could not save.');
    expect(host.querySelector('textarea')!.value).toContain('Maya and I');

    const text = 'Maya and I fall in love';
    worldApi.addDestiny.mockResolvedValueOnce({ ...open, destinies: [{ ...destiny, text }] });
    await click(button('Add destiny'));
    expect(worldApi.addDestiny).toHaveBeenLastCalledWith('one', { text, strength: 'bound', pace: 'slow' });
    expect(host.querySelector('textarea')!.value).toBe('');
    expect(host.textContent).toContain('First signs · Bound · Steady');
    expect(host.textContent).toContain('Refused once');
    expect(host.textContent).not.toContain('Could not save.');
  });

  it('does not let a ninth destiny push out the first', async () => {
    worldApi.get.mockResolvedValue({ ...open, destinies: Array.from({ length: 8 }, (_, i) => ({ ...destiny, id: `d${i}` })) });
    await mount();
    expect(() => button('Add destiny')).toThrow();
    expect(host.textContent).toContain('Remove one to add another');
  });

  it('neither asks for nor shows hidden things until the curtain is open, and hides them at once', async () => {
    const secrets = ['She sold the bakery.', 'to leave town', 'Someone cut the lights.', 'A debt came due.', 'Tomas burned it.', 'Unseen Ines'];
    await mount();
    await mount('one', 1);
    expect(worldApi.get.mock.calls.every(([, curtain]) => !curtain)).toBe(true);
    expect(host.textContent).toContain('2 things are moving that you don’t know about.');
    for (const s of secrets) expect(host.textContent).not.toContain(s);

    await click(button('Look behind the curtain'));
    expect(worldApi.get).toHaveBeenLastCalledWith('one', true);
    for (const s of secrets) expect(host.textContent).toContain(s);
    expect(host.querySelector('.wld-clock')?.getAttribute('aria-label')).toBe('2 of 6');

    // A change answers without the curtain; the panel asks again instead of blanking.
    worldApi.patch.mockResolvedValue({ ...open, tempo: 'calm' });
    await click(host.querySelector<HTMLElement>('input[value=calm]')!);
    expect(host.textContent).toContain('Tomas burned it.');

    worldApi.get.mockReturnValue(new Promise(() => undefined));
    await click(button('Close the curtain'));
    for (const s of secrets) expect(host.textContent).not.toContain(s);
  });

  it('ignores a late answer for another chat', async () => {
    const old = deferred<WorldView>();
    worldApi.get.mockImplementation((id: string) => (id === 'one' ? old.promise : Promise.resolve({ ...open, place: 'The new place' })));
    await mount('one');
    await mount('two');
    await act(async () => old.resolve({ ...open, place: 'The old place' }));
    expect(host.textContent).toContain('The new place');
    expect(host.textContent).not.toContain('The old place');
    expect(onView.mock.calls.map(([v]) => v.place)).toEqual(['The new place']);
  });

  it('ignores an older answer that arrives after a newer one', async () => {
    const slow = deferred<WorldView>();
    worldApi.get.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ ...open, place: 'Newer' });
    await mount('one', 0);
    await mount('one', 1);
    await act(async () => slow.resolve({ ...open, place: 'Older' }));
    expect(host.textContent).toContain('Newer');
    expect(host.textContent).not.toContain('Older');
  });

  it('offers a part only to walk-ons and confirms before removing one', async () => {
    const part = deferred<void>();
    onPromote.mockReturnValue(part.promise);
    worldApi.removePerson.mockResolvedValue({ ...open, people: [open.people[0]] });
    await mount();
    expect(() => button('Give Maya a full part')).toThrow();
    await click(button('Give Tomas a full part'));
    expect(onPromote).toHaveBeenCalledExactlyOnceWith('p1');
    expect(host.textContent).toContain('Writing their part');
    await act(async () => part.reject(new Error('No model is set up.')));
    expect(host.textContent).toContain('No model is set up.');

    await click(button('Remove Tomas from this world'));
    expect(worldApi.removePerson).not.toHaveBeenCalled();
    await click(button('Remove'));
    expect(worldApi.removePerson).toHaveBeenCalledExactlyOnceWith('one', 'p1');
  });
});

describe('Full parts', () => {
  it('keeps a part being written when the panel is closed and reopened', async () => {
    const part = deferred<void>();
    onPromote.mockReturnValue(part.promise);
    await mount();
    await click(button('Give Tomas a full part'));
    await act(async () => root.render(null));
    await mount();
    expect(host.textContent).toContain('Writing their part');
    expect(() => button('Give Tomas a full part')).toThrow();
    await act(async () => part.reject(new Error('It timed out.')));
    expect(host.textContent).toContain('It timed out.');
    expect(button('Give Tomas a full part')).toBeTruthy();
    expect(onPromote).toHaveBeenCalledTimes(1);
  });

  it('cannot start while the world is off', async () => {
    worldApi.get.mockResolvedValue({ ...open, enabled: false });
    await mount();
    expect((button('Give Tomas a full part') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Pass time', () => {
  it('opens outside its parent, moves by keyboard, closes on Escape and outside, and reports the choice', async () => {
    const onPass = vi.fn();
    await act(async () => root.render(<PassTime disabled={false} onPass={onPass} />));
    const menu = () => document.querySelector('[role=menu]');
    await click(button('Pass time'));
    expect(host.contains(menu())).toBe(false);
    expect(document.activeElement?.textContent).toBe('A couple of hours');
    await key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement?.textContent).toBe('A couple of weeks');
    await key(document.activeElement!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button('Pass time'));

    await click(button('Pass time'));
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(menu()).toBeNull();

    await click(button('Pass time'));
    await click(button('Until morning'));
    expect(onPass).toHaveBeenCalledExactlyOnceWith('tomorrow');
    expect(menu()).toBeNull();
  });
});
