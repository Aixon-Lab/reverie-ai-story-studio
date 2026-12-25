/**
 * The assistant's state. One answer is written at a time and it belongs to the
 * thread it was asked in: opening another thread neither shows it there nor
 * stops it.
 */
import { collapse } from '../../lib/motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TAG_THREAD, type AssistantEdit, type AssistantStep, type AssistantThread, type AssistantThreadInfo, type AssistantTurn, type AssistantView } from '@shared/assistant';
import { assistantApi, streamAssistant } from '../../api';
import { forgetOldThreads, oldThreads } from '../../lib/assistantPersist';
import { editorClosed, useTags, type ApplyResult } from '../../lib/tags';

/** An answer being written. `threadId` is null until the server has named a new thread. */
interface Live { threadId: string | null; question: string; text: string; steps: AssistantStep[]; tagging: boolean }

const local = (role: AssistantTurn['role'], text: string, extra: Partial<AssistantTurn> = {}): AssistantTurn =>
  ({ id: `local-${Date.now()}-${Math.random()}`, role, text, at: Date.now(), ...extra });

const REFUSED: Record<Exclude<ApplyResult, 'applied' | 'draft'>, string> = {
  changed: 'That message has been edited since, so it was left alone.',
  gone: 'That message is not in the open chat any more.',
};

/** A change that is in an open editor. The card's own state only moves once Save is pressed. */
export interface Draft { turnId: string; messageId: string; state: 'applied' | 'undone' }

export function useAssistant(open: boolean) {
  const [threads, setThreads] = useState<AssistantThreadInfo[]>([]);
  /** null is a new thread that has not been asked anything yet. */
  const [current, setCurrent] = useState<string | null>(null);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  /** The question being typed. It lives here so closing the window keeps it. */
  const [input, setInput] = useState('');
  /** A thread is being fetched; the conversation is unknown until it arrives. */
  const [opening, setOpening] = useState(false);
  const openingNow = useRef(false);
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const draftsNow = useRef<Draft[]>([]);
  const keepDrafts = useCallback((next: Draft[]) => { draftsNow.current = next; setDrafts(next); }, []);
  const stopper = useRef<(() => void) | null>(null);
  const shown = useRef<string | null>(null);
  shown.current = current;

  const refresh = useCallback(async (): Promise<AssistantThreadInfo[]> => {
    try {
      const list = (await assistantApi.threads()).filter((t) => t.id !== TAG_THREAD);
      setThreads(list);
      setListState('ready');
      return list;
    } catch {
      setListState((s) => (s === 'ready' ? s : 'failed'));
      return []; /* the list can wait; asking still works */
    }
  }, []);

  const go = useCallback(async (id: string | null) => {
    setCurrent(id); shown.current = id; setError(null); setTurns([]);
    openingNow.current = !!id; setOpening(!!id);
    if (!id) return;
    try {
      const t = await assistantApi.thread(id);
      if (shown.current === id) setTurns(t.turns);
    } catch (err: any) { if (shown.current === id) setError(err?.message ?? 'That thread could not be opened.'); }
    if (shown.current === id) { openingNow.current = false; setOpening(false); }
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (!open || started.current) return;
    started.current = true;
    void (async () => {
      const old = oldThreads();
      if (old) { try { await assistantApi.importOld(old); forgetOldThreads(); } catch { /* still in the browser, so it is tried again next time */ } }
      const [latest] = await refresh();
      // Pick up where they left off today; an older question deserves a clean page.
      if (latest && Date.now() - latest.updatedAt < 6 * 3600_000 && shown.current === null && !stopper.current) void go(latest.id);
    })();
  }, [open, refresh, go]);
  useEffect(() => () => stopper.current?.(), []);

  /** False if the question was not taken, so the words stay in the box. */
  const ask = useCallback((question: string, view: AssistantView, retry = false): boolean => {
    const q = question.trim();
    // A thread still on its way would overwrite the question when it lands.
    if (!q || stopper.current || openingNow.current) return false;
    const threadId = shown.current;
    setError(null);
    setTurns((t) => {
      const kept = retry ? t.slice(0, Math.max(0, t.findLastIndex((x) => x.role === 'user'))) : t;
      return [...kept, local('user', q, { where: view.label })];
    });
    let mine: Live = { threadId, question: q, text: '', steps: [], tagging: false };
    const set = (patch: Partial<Live>) => { mine = { ...mine, ...patch }; setLive(mine); };
    set({});
    const finish = (text: string, stopped: boolean, problem?: string) => {
      stopper.current = null; setLive(null);
      if (shown.current === mine.threadId) {
        if (text.trim()) setTurns((t) => [...t, local('assistant', text.trim(), { steps: mine.steps, stopped })]);
        if (problem) setError(problem);
      }
      void refresh();
    };
    stopper.current = streamAssistant({ question: q, threadId: threadId ?? undefined, view, retry }, {
      onThread: (id) => {
        // Stay with the new thread only if the user has not moved on meanwhile.
        if (shown.current === mine.threadId) { shown.current = id; setCurrent(id); }
        set({ threadId: id });
        void refresh();
      },
      onStep: (s) => set({ steps: [...mine.steps, s] }),
      onReset: () => set({ text: '' }),
      onDelta: (d) => set({ text: mine.text + d }),
      onDone: (full) => finish(full || mine.text, false),
      onError: (m) => finish(mine.text, true, m),
      onAbort: () => finish(mine.text, true),
    });
    return true;
  }, [refresh]);

  const mark = useCallback(async (turnId: string, messageId: string, state: 'applied' | 'undone') => {
    setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, edits: x.edits?.map((e) => (e.messageId === messageId ? { ...e, state } : e)) } : x)));
    try { await assistantApi.setEdit(turnId, messageId, state); }
    catch { setError(`The message was changed, but the assistant could not note it as ${state === 'applied' ? 'applied' : 'undone'}.`); }
  }, []);
  useEffect(() => {
    const closed = (messageId: string, saved: boolean) => {
      const mine = draftsNow.current.filter((d) => d.messageId === messageId);
      if (!mine.length) return;
      keepDrafts(draftsNow.current.filter((d) => d.messageId !== messageId));
      if (saved) for (const d of mine) void mark(d.turnId, d.messageId, d.state);
    };
    editorClosed.add(closed);
    return () => { editorClosed.delete(closed); };
  }, [keepDrafts, mark]);

  /** Put an edit into the story, or take it back out. */
  const place = useCallback(async (turnId: string, edit: AssistantEdit, state: 'applied' | 'undone') => {
    const { bridge } = useTags.getState();
    if (!bridge || bridge.chatId !== edit.chatId) { setError('Open the chat this message is in first.'); return; }
    const [from, to] = state === 'applied' ? [edit.before, edit.after] : [edit.after, edit.before];
    let result: ApplyResult;
    try { result = await bridge.apply(edit.messageId, from, to); }
    catch (err: any) { setError(err?.message ?? 'The change could not be saved.'); return; }
    if (result === 'changed' || result === 'gone') { setError(REFUSED[result]); return; }
    if (result === 'draft') {
      keepDrafts([...draftsNow.current.filter((d) => d.turnId !== turnId || d.messageId !== edit.messageId), { turnId, messageId: edit.messageId, state }]);
      return;
    }
    await mark(turnId, edit.messageId, state);
  }, [keepDrafts, mark]);

  /** Resolves false when nothing was changed, so the instruction can be offered again. */
  const change = useCallback(async (question: string, where: string): Promise<boolean> => {
    const q = question.trim();
    const { tags, bridge } = useTags.getState();
    if (!q || stopper.current || openingNow.current || !bridge) return false;
    const tagged = tags.flatMap((t) => { const text = bridge.read(t.messageId); return text?.trim() ? [{ ...t, text }] : []; });
    if (!tagged.length) { setError('Tag a message first.'); return false; }
    setError(null);
    const asked = local('user', q, { tags: tagged.map((t) => ({ chatId: bridge.chatId, ...t })) });
    setTurns((t) => [...t, asked]);
    setLive({ threadId: TAG_THREAD, question: q, text: '', steps: [], tagging: true });
    const abort = new AbortController();
    stopper.current = () => abort.abort();
    try {
      const out = await assistantApi.tag({ chatId: bridge.chatId, question: q, where, tagged }, abort.signal);
      if (shown.current === TAG_THREAD) setTurns((t) => [...t.filter((x) => x.id !== asked.id), ...out.turns]);
      stopper.current = null; setLive(null);
      for (const turn of out.turns) for (const e of turn.edits ?? []) await place(turn.id, e, 'applied');
      return true;
    } catch (err: any) {
      stopper.current = null; setLive(null);
      // Nothing was changed: take the unanswered request back out.
      if (shown.current === TAG_THREAD) setTurns((t) => t.filter((x) => x.id !== asked.id));
      if (shown.current === TAG_THREAD && !abort.signal.aborted) setError(err?.message ?? 'The change could not be made.');
      return false;
    }
  }, [place]);

  const stop = useCallback(() => { stopper.current?.(); }, []);
  const stopIf = (id: string) => { if (live && (live.threadId === id || (!live.threadId && !current))) stop(); };

  const clear = async (id: string | null) => {
    if (!id) return;
    stopIf(id);
    try { await assistantApi.clear(id); } catch (err: any) { if (id !== TAG_THREAD) { setError(err?.message ?? 'That could not be cleared.'); return; } }
    if (shown.current === id) { setTurns([]); setError(null); }
    void refresh();
  };
  const remove = async (id: string) => {
    stopIf(id);
    try { await assistantApi.remove(id); } catch (err: any) { setError(err?.message ?? 'That could not be deleted.'); return; }
    await collapse(document.querySelector(`[data-thread="${CSS.escape(id)}"]`));
    if (shown.current === id) void go(null);
    void refresh();
  };
  const removeAll = async () => {
    if (live && !live.tagging) stop();
    try { await assistantApi.removeAll(); } catch (err: any) { setError(err?.message ?? 'Those could not be deleted.'); return; }
    if (shown.current !== TAG_THREAD) void go(null);
    void refresh();
  };
  const rename = async (id: string, title: string) => {
    if (!title.trim()) return;
    const before = threads.find((t) => t.id === id)?.title;
    if (before === title.trim()) return;
    setThreads((l) => l.map((t) => (t.id === id ? { ...t, title: title.trim() } : t)));
    try { await assistantApi.rename(id, title.trim()); }
    catch (err: any) {
      setThreads((l) => l.map((t) => (t.id === id && before !== undefined ? { ...t, title: before } : t)));
      setError(err?.message ?? 'That thread could not be renamed.');
    }
    void refresh();
  };

  return {
    threads, current, turns, drafts, error, busy: !!live,
    input, setInput, opening, listState, refresh,
    /** The answer being written, when it belongs to the thread on screen. */
    live: live && live.threadId === current ? live : null,
    go, ask, change, place, stop, clear, remove, removeAll, rename,
  };
}
