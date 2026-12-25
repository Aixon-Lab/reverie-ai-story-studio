/** The in-story phone (shared/phone.ts, server/phone/). Every response is the phone as of now. */
import { Router, type Response } from 'express';
import { PHOTO_WORDS_MAX, viewPhone } from '../../shared/phone';
import { loadPhone, deletePhone } from '../phone/store';
import {
  addComment, createPost, initPhone, markRead, patchPhoneSettings, PhoneCameraError, pulse, sendDm, sendText,
  setRelation, updateAccount, getPhone, type PhotoInput,
} from '../phone/service';
import { ZdrViolationError } from '../providers/zdr';
import { describePhoto, gramPeople, postAction, sharePost, blockPersona } from '../phone/service';
import { dirs, readBlob } from '../storage';
import path from 'node:path';

export const phone = Router();

function fail(res: Response, err: any) {
  if (err instanceof PhoneCameraError) return res.status(400).json({ error: err.message });
  if (err instanceof ZdrViolationError) return res.status(409).json({ error: err.message, code: 'zdr' });
  if (String(err?.message).includes('NO_IMAGE_API')) return res.status(400).json({ error: 'No camera is set up. Add an image key in Phone settings.' });
  console.error('[phone]', err);
  return res.status(502).json({ error: err?.message ?? 'The phone could not do that.' });
}

const view = (state: Awaited<ReturnType<typeof loadPhone>>) => (state ? viewPhone(state, Date.now()) : null);

function photoFrom(body: any): PhotoInput | undefined {
  const p = body?.photo;
  if (!p || typeof p !== 'object') return undefined;
  if (p.kind === 'camera' && typeof p.request === 'string' && p.request.trim()) return { kind: 'camera', request: p.request.slice(0, 600), selfie: p.selfie !== false };
  if (p.kind === 'described' && typeof p.text === 'string' && p.text.trim()) return { kind: 'described', text: p.text.slice(0, PHOTO_WORDS_MAX) };
  if (p.kind === 'upload' && typeof p.dataUrl === 'string') return { kind: 'upload', dataUrl: p.dataUrl, alt: typeof p.alt === 'string' ? p.alt.slice(0, 300) : undefined };
  if (p.kind === 'gallery' && typeof p.imageId === 'string' && /^[a-f0-9-]{36}$/i.test(p.imageId)) return { kind: 'gallery', imageId: p.imageId };
  if (p.kind === 'video' && typeof p.dataUrl === 'string' && typeof p.alt === 'string') return { kind: 'video', dataUrl: p.dataUrl, alt: p.alt.slice(0, 300) };
  return undefined;
}

phone.get('/phone/:chatId', async (req, res) => {
  try { res.json(view(await getPhone(req.params.chatId))); } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/init', async (req, res) => {
  try { res.json(view(await initPhone(req.params.chatId, { force: req.body?.force === true }))); } catch (err) { fail(res, err); }
});

phone.delete('/phone/:chatId', async (req, res) => {
  try { await deletePhone(req.params.chatId); res.json(null); } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/text', async (req, res) => {
  try {
    res.json(view(await sendText(req.params.chatId, {
      threadId: typeof req.body?.threadId === 'string' ? req.body.threadId : undefined,
      to: Array.isArray(req.body?.to) ? req.body.to.filter((x: unknown) => typeof x === 'string').slice(0, 12) : undefined,
      text: typeof req.body?.text === 'string' ? req.body.text : undefined,
      photo: photoFrom(req.body),
    })));
  } catch (err) { fail(res, err); }
});

/** Write a photo out from a rough idea. Nothing is sent or saved until the owner uses it. */
phone.post('/phone/:chatId/describe', async (req, res) => {
  try { res.json({ text: await describePhoto(req.params.chatId, typeof req.body?.request === 'string' ? req.body.request.slice(0, 1200) : '') }); } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/gram/post', async (req, res) => {
  const photo = photoFrom(req.body);
  if (!photo) return res.status(400).json({ error: 'A post needs a photo.' });
  try { res.json(view(await createPost(req.params.chatId, { caption: req.body?.caption, photo,
    kind: ['story', 'reel'].includes(req.body?.kind) ? req.body.kind : 'post' }))); } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/gram/comment', async (req, res) => {
  try {
    res.json(view(await addComment(req.params.chatId, { postId: String(req.body?.postId ?? ''), text: String(req.body?.text ?? ''),
      replyTo: typeof req.body?.replyTo === 'string' ? req.body.replyTo : undefined })));
  } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/gram/dm', async (req, res) => {
  try {
    res.json(view(await sendDm(req.params.chatId, { personaId: String(req.body?.personaId ?? ''),
      text: typeof req.body?.text === 'string' ? req.body.text : undefined, photo: photoFrom(req.body) })));
  } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/gram/relation', async (req, res) => {
  try {
    res.json(view(await setRelation(req.params.chatId, { personaId: String(req.body?.personaId ?? ''),
      iFollow: typeof req.body?.iFollow === 'boolean' ? req.body.iFollow : undefined,
      followsMe: typeof req.body?.followsMe === 'boolean' ? req.body.followsMe : undefined })));
  } catch (err) { fail(res, err); }
});

phone.patch('/phone/:chatId/gram/account', async (req, res) => {
  try { res.json(view(await updateAccount(req.params.chatId, req.body ?? {}))); } catch (err) { fail(res, err); }
});

phone.post('/phone/:chatId/read', async (req, res) => {
  try {
    res.json(view(await markRead(req.params.chatId, { threadId: typeof req.body?.threadId === 'string' ? req.body.threadId : undefined,
      notifications: req.body?.notifications === true })));
  } catch (err) { fail(res, err); }
});

phone.patch('/phone/:chatId/settings', async (req, res) => {
  try { res.json(view(await patchPhoneSettings(req.params.chatId, req.body ?? {}))); } catch (err) { fail(res, err); }
});

/** Called by the chat after each story turn; cheap and rate-limited server-side. */
phone.post('/phone/:chatId/pulse', async (req, res) => {
  try { res.json(await pulse(req.params.chatId)); } catch (err) { fail(res, err); }
});

phone.get('/phone/:chatId/gram/people', async (req, res) => {
  try { res.json(await gramPeople(req.params.chatId, req.query.list === 'following' ? 'following' : 'followers', Number(req.query.offset) || 0)); } catch (err) { fail(res, err); }
});
phone.post('/phone/:chatId/gram/action', async (req, res) => {
  if (!['like', 'save', 'delete'].includes(req.body?.action)) return res.status(400).json({ error: 'Unknown post action.' });
  try { res.json(view(await postAction(req.params.chatId, { postId: String(req.body.postId), action: req.body.action, value: typeof req.body.value === 'boolean' ? req.body.value : undefined }))); } catch (err) { fail(res, err); }
});
phone.post('/phone/:chatId/gram/share', async (req, res) => {
  try { res.json(view(await sharePost(req.params.chatId, { postId: String(req.body?.postId), personaId: String(req.body?.personaId) }))); } catch (err) { fail(res, err); }
});
phone.post('/phone/:chatId/gram/block', async (req, res) => {
  try { res.json(view(await blockPersona(req.params.chatId, String(req.body?.personaId), req.body?.blocked !== false))); } catch (err) { fail(res, err); }
});
phone.get('/phone/:chatId/media/:file', async (req, res) => {
  const file = req.params.file;
  if (!/^[a-f0-9-]{36}\.(mp4|webm)$/.test(file)) return res.sendStatus(400);
  try {
    const s = await loadPhone(req.params.chatId);
    if (!s?.gram.posts.some(p => p.videoId === file && p.at <= Date.now() && (!p.expiresAt || p.expiresAt > Date.now()))) return res.sendStatus(404);
    const bytes = await readBlob(path.join(dirs.images, file));
    res.type(file.endsWith('.mp4') ? 'video/mp4' : 'video/webm');
    res.setHeader('Accept-Ranges', 'bytes');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const start = Number(range[1]), end = Math.min(bytes.length - 1, range[2] ? Number(range[2]) : bytes.length - 1);
      if (start > end || start >= bytes.length) { res.setHeader('Content-Range', `bytes */${bytes.length}`); return res.sendStatus(416); }
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${bytes.length}`);
      return res.send(bytes.subarray(start, end + 1));
    }
    res.send(bytes);
  } catch { res.sendStatus(404); }
});
