/** Reverie Assistant: threads, questions about anything in the library, and changes to tagged messages. */
import { Router } from 'express';
import { MAX_TAGS, TAG_THREAD, threadTitle, type AssistantTurn, type AssistantView } from '../../shared/assistant';
import { stripImagePayloads } from '../../shared/engine/assistantContext';
import { answer } from '../assistant/agent';
import { changeTagged, type Tagged } from '../assistant/tag';
import { addTurns, changeThread, createThread, listThreads, loadThread, newTurn, removeAllThreads, removeThread } from '../assistant/threads';

export const assistant = Router();

const MAX_QUESTION = 8000;
const text = (v: unknown, max: number) => (typeof v === 'string' ? stripImagePayloads(v).trim().slice(0, max) : '');

function viewOf(raw: any): AssistantView {
  const path = text(raw?.path, 300);
  return {
    path: path.startsWith('/') ? path : '/', label: text(raw?.label, 120) || 'Reverie',
    drawer: text(raw?.drawer, 60) || undefined, phone: raw?.phone === true, screen: text(raw?.screen, 6000) || undefined,
  };
}

assistant.get('/assistant/threads', async (_req, res, next) => {
  try { res.json(await listThreads()); } catch (err) { next(err); }
});
assistant.delete('/assistant/threads', async (_req, res, next) => {
  try { await removeAllThreads(); res.json({ ok: true }); } catch (err) { next(err); }
});

/** Threads from the older Desk, which kept them in the browser. Safe to repeat. */
assistant.post('/assistant/threads/import', async (req, res, next) => {
  try {
    for (const [key, rows] of Object.entries(req.body?.threads ?? {}).slice(0, 500)) {
      if (!Array.isArray(rows)) continue;
      const turns = rows.slice(-200).flatMap((m: any) => (text(m?.text, 1) ? [newTurn({ role: m.role === 'assistant' ? 'assistant' : 'user', text: text(m.text, 20_000) })] : []));
      if (turns.length) await createThread({ id: `desk-${key}`.slice(0, 120), title: threadTitle(turns.find((t) => t.role === 'user')?.text ?? turns[0].text), turns });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});
assistant.get('/assistant/threads/:id', async (req, res, next) => {
  try {
    const thread = await loadThread(req.params.id);
    if (thread) return res.json(thread);
    if (req.params.id === TAG_THREAD) return res.json({ id: TAG_THREAD, title: 'Tagged edits', createdAt: 0, updatedAt: 0, turns: [] });
    res.status(404).json({ error: 'That thread was deleted.' });
  } catch (err) { next(err); }
});
assistant.patch('/assistant/threads/:id', async (req, res, next) => {
  try {
    const title = text(req.body?.title, 80);
    const thread = await changeThread(req.params.id, (t) => {
      if (title && t.id !== TAG_THREAD) t.title = title;
      if (req.body?.clear === true) t.turns = [];
    });
    res.status(thread ? 200 : 404).json(thread ?? { error: 'That thread was deleted.' });
  } catch (err) { next(err); }
});
assistant.delete('/assistant/threads/:id', async (req, res, next) => {
  try { await removeThread(req.params.id); res.json({ ok: true }); } catch (err) { next(err); }
});
/** Whether a change is in the story now. */
assistant.patch('/assistant/threads/tags/turns/:turn', async (req, res, next) => {
  try {
    const state = req.body?.state === 'undone' ? 'undone' as const : 'applied' as const;
    const thread = await changeThread(TAG_THREAD, (t) => {
      const edit = t.turns.find((x) => x.id === req.params.turn)?.edits?.find((e) => e.messageId === req.body?.messageId);
      if (edit) edit.state = state;
    });
    res.status(thread ? 200 : 404).json(thread ?? { error: 'That thread was cleared.' });
  } catch (err) { next(err); }
});

/** Ends with the client: leaving, or pressing Stop, cancels the model call. */
function untilClosed(res: import('express').Response): AbortSignal {
  const stop = new AbortController();
  res.on('close', () => { if (!res.writableEnded) stop.abort(); });
  return stop.signal;
}

assistant.post('/assistant/tag', async (req, res) => {
  const chatId = text(req.body?.chatId, 200);
  const ask = text(req.body?.question, MAX_QUESTION);
  const tagged: Tagged[] = (Array.isArray(req.body?.tagged) ? req.body.tagged : []).slice(0, MAX_TAGS)
    .filter((t: any) => typeof t?.messageId === 'string' && typeof t.text === 'string' && t.text.trim())
    .map((t: any) => ({ messageId: t.messageId, name: text(t.name, 120) || 'Someone', text: t.text }));
  if (!ask) return res.status(400).json({ error: 'Say what to change.' });
  if (!chatId || !tagged.length) return res.status(400).json({ error: 'Tag a message first.' });
  const signal = untilClosed(res);
  try {
    const thread = await createThread({ id: TAG_THREAD, title: 'Tagged edits' });
    const out = await changeTagged({ chatId, tagged, ask, history: thread.turns, signal });
    if (signal.aborted) return;
    const turns = [
      newTurn({ role: 'user', text: ask, where: text(req.body?.where, 120) || undefined, tags: tagged.map((t) => ({ chatId, messageId: t.messageId, name: t.name, text: t.text.slice(0, 200) })) }),
      newTurn({ role: 'assistant', text: out.text, ...(out.edits.length ? { edits: out.edits } : {}) }),
    ];
    await addTurns(TAG_THREAD, turns);
    res.json({ turns });
  } catch (err: any) {
    if (!signal.aborted) res.status(err?.status ?? 502).json({ error: err?.message ?? 'The change could not be made.' });
  }
});

assistant.post('/assistant', async (req, res) => {
  const question = text(req.body?.question, MAX_QUESTION);
  if (!question) return res.status(400).json({ error: 'Ask a question first.' });
  const view = viewOf(req.body?.view);
  const asked = text(req.body?.threadId, 200);
  if (asked === TAG_THREAD) return res.status(400).json({ error: 'Tag a message to use this thread.' });

  let history: AssistantTurn[] = [];
  let threadId = '';
  try {
    const existing = asked ? await loadThread(asked) : null;
    const thread = existing ?? await createThread({ title: threadTitle(question) });
    threadId = thread.id;
    history = thread.turns;
    if (req.body?.retry === true) {
      const from = history.findLastIndex((t) => t.role === 'user');
      if (from >= 0) { history = history.slice(0, from); await changeThread(threadId, (t) => { t.turns = t.turns.slice(0, from); }); }
    }
    await changeThread(threadId, (t) => {
      if (!t.turns.length) t.title = threadTitle(question);
      t.turns.push(newTurn({ role: 'user', text: question, where: view.label })); t.updatedAt = Date.now();
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message ?? 'The thread could not be saved.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  const signal = untilClosed(res);
  const send = (event: string, data: unknown) => { if (!signal.aborted && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  send('thread', { id: threadId });
  let shown = '';
  try {
    const out = await answer({
      question, view, history, signal,
      onDelta: (t) => { shown += t; send('delta', { text: t }); },
      onReset: () => { shown = ''; send('reset', {}); },
      onStep: (step) => send('step', step),
    });
    const said = signal.aborted ? shown.trim() : out.text;
    if (said) await addTurns(threadId, [newTurn({ role: 'assistant', text: said, ...(out.steps.length ? { steps: out.steps } : {}), ...(signal.aborted ? { stopped: true } : {}) })]);
    if (said) send('done', { text: said });
    else send('error', { message: 'The model returned nothing. Try again.' });
  } catch (err: any) {
    if (shown.trim()) await addTurns(threadId, [newTurn({ role: 'assistant', text: shown.trim(), stopped: true })]).catch(() => undefined);
    send('error', { message: err?.message ?? 'The assistant could not reach the model.' });
  }
  if (!res.writableEnded) res.end();
});
