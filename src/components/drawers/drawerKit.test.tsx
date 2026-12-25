// @vitest-environment happy-dom
// Typing must survive slow and failing saves.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftInput } from './drawerKit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

const input = () => host.querySelector('input')!;
const type = (text: string) => act(() => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(input(), text);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const focus = () => act(() => { input().focus(); });
const blur = () => act(async () => { input().blur(); });
const enter = () => act(async () => {
  input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
});

describe('DraftInput', () => {
  it('keeps what is typed while an earlier save is still in flight', async () => {
    const first = deferred();
    const onCommit = vi.fn().mockReturnValueOnce(first.promise);
    act(() => root.render(<DraftInput value="" onCommit={onCommit} />));
    focus();
    type('ab');
    await enter();
    type('abc');
    await act(async () => { first.resolve(); });
    expect(input().value).toBe('abc');
    await blur();
    expect(onCommit).toHaveBeenLastCalledWith('abc');
  });

  it('keeps the text and tries again after a failure, even when blur overlapped it', async () => {
    const first = deferred();
    const onCommit = vi.fn().mockReturnValueOnce(first.promise);
    act(() => root.render(<DraftInput value="old" onCommit={onCommit} />));
    focus();
    type('new');
    await enter();
    await blur();
    await act(async () => { first.reject(new Error('offline')); });
    expect(input().value).toBe('new');
    focus();
    await blur();
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('saves on unmount', () => {
    const onCommit = vi.fn();
    act(() => root.render(<DraftInput value="" onCommit={onCommit} />));
    focus();
    type('kept');
    act(() => root.render(<div />));
    expect(onCommit).toHaveBeenCalledWith('kept');
  });
});
