// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../store', () => ({ useApp: (pick: (s: any) => unknown) => pick({ settings: {} }) }));
import { MessageEditor } from '../MessageEditor';
import { closeEditor, useTags } from '../../lib/tags';
import { assistantApi } from '../../api';
import { useAssistant } from './useAssistant';
import { AnswerText } from './AnswerText';
import { describeView, readScreen } from './screen';

let host: HTMLDivElement; let root: Root;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; delete (document as any).elementsFromPoint; });

describe('reading the screen', () => {
  it('takes what is visible and typed, never a password or key', () => {
    host.innerHTML = `<p id="a">Maya waits.</p><p id="gone">Scrolled away.</p><nav class="left-rail">Other chats</nav>
      <input type="password" value="hunter2"><input aria-label="API key" value="sk-123"><textarea aria-label="Reply">Half a thought</textarea>
      <div class="reverie-layer">The assistant itself</div>`;
    const box = { left: 0, top: 0, right: 50, bottom: 20 } as DOMRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box);
    Range.prototype.getBoundingClientRect = () => box;
    document.elementsFromPoint = () => [...document.querySelectorAll('*')].filter((e) => e.id !== 'gone' && !e.contains(document.getElementById('gone')));
    const s = readScreen();
    expect(s).toContain('Maya waits.'); expect(s).toContain('[Reply, typed: Half a thought]');
    for (const no of ['hunter2', 'sk-123', 'Scrolled away', 'Other chats', 'assistant itself']) expect(s).not.toContain(no);
    vi.restoreAllMocks();
  });
  it('names the page', () => {
    const names = { chats: [{ id: 'c1', title: 'The quay' }], characters: [{ id: 'm', name: 'Maya' }] };
    expect(describeView('/chat/c1', names, 'preset')).toMatchObject({ label: 'The quay', drawer: 'Presets', phone: false });
    expect(describeView('/mind/c1/m', names, null).label).toBe('Maya’s mind in The quay');
    expect(describeView('/novels/x', names, null).label).toBe('Novel Studio');
  });
});

describe('an answer', () => {
  it('shows lists and emphasis, and treats markup as plain words', async () => {
    await act(async () => root.render(<AnswerText text={'**Yes.** See:\n- one\n- *two*\n\n<img src=x onerror=1>\n1. a\n2. b'} />));
    expect(host.querySelectorAll('ul li')).toHaveLength(2); expect(host.querySelectorAll('ol li')).toHaveLength(2);
    expect(host.querySelector('strong')!.textContent).toBe('Yes.'); expect(host.querySelector('img')).toBeNull();
  });
});

describe('editing a message', () => {
  it('shows the whole message, and saves, cancels and tags', async () => {
    const on = { save: vi.fn(), cancel: vi.fn(), tag: vi.fn() };
    await act(async () => root.render(<MessageEditor value={'"Hi." *She waves.*'} onChange={vi.fn()} onSave={on.save} onCancel={on.cancel} onTag={on.tag} />));
    const box = host.querySelector('textarea')!;
    expect(host.querySelector('.msg-editor-ink')!.textContent).toBe('"Hi." *She waves.*\n');
    expect(document.activeElement).toBe(box);
    await act(async () => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes('Tag'))!.click());
    expect(on.save).toHaveBeenCalledOnce(); expect(on.cancel).toHaveBeenCalledOnce(); expect(on.tag).toHaveBeenCalledOnce();
  });
});

describe('a change made while the message is open in the editor', () => {
  it('is only a draft until Save, and is gone on Cancel', async () => {
    const saved = vi.spyOn(assistantApi, 'setEdit').mockResolvedValue(undefined as any);
    const edit = { chatId: 'c', messageId: 'm', name: 'Maya', before: 'toast', after: 'crumpet', state: 'ready' as const };
    vi.spyOn(assistantApi, 'tag').mockResolvedValue({ turns: [{ id: 't', role: 'assistant', text: 'Done.', at: 1, edits: [edit] }] } as any);
    vi.spyOn(assistantApi, 'thread').mockResolvedValue({ turns: [] } as any);
    useTags.getState().setBridge({ chatId: 'c', read: () => 'toast', apply: async () => 'draft' });
    useTags.getState().tag({ messageId: 'm', name: 'Maya' });
    let a!: ReturnType<typeof useAssistant>;
    const Probe = () => { a = useAssistant(false); return null; };
    await act(async () => root.render(<Probe />));
    await act(async () => a.go('tags')); await act(async () => a.change('a crumpet', 'x'));
    expect(a.drafts).toEqual([{ turnId: 't', messageId: 'm', state: 'applied' }]); expect(a.turns[0].edits![0].state).toBe('ready');
    await act(async () => closeEditor('m', false));
    expect(a.drafts).toEqual([]); expect(a.turns[0].edits![0].state).toBe('ready'); expect(saved).not.toHaveBeenCalled();
    await act(async () => a.place('t', edit, 'applied')); await act(async () => closeEditor('m', true));
    expect(a.drafts).toEqual([]); expect(a.turns[0].edits![0].state).toBe('applied'); expect(saved).toHaveBeenCalledWith('t', 'm', 'applied');
    vi.restoreAllMocks(); useTags.getState().setBridge(null);
  });
});

describe('tags', () => {
  it('keeps the latest few, never the same message twice, and drops them with the chat', () => {
    const s = useTags.getState();
    s.setBridge({ chatId: 'c', read: () => '', apply: async () => 'applied' });
    for (const id of ['1', '2', '1', '3', '4', '5']) s.tag({ messageId: id, name: id });
    expect(useTags.getState().tags.map((t) => t.messageId)).toEqual(['1', '3', '4', '5']);
    s.setBridge(null); expect(useTags.getState().tags).toEqual([]);
  });
});
