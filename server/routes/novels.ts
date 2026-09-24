/** Local novel projects. Each source is frozen when the project is created. */
import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChatMessage, ChatMeta, TextConnection } from '../../shared/types';
import type { NovelProject, NovelPreview, NovelSource } from '../../shared/novel';
import { DEFAULT_NOVEL_TYPOGRAPHY, nextSourceBatch, normalizeTypography, novelWordCount } from '../../shared/novel';
import { appendProse, novelDocText, proseToDoc, sanitizeNovelDoc } from '../../shared/novelDoc';
import { dirs, listJsonFiles, readBlob, readJson, sanitizeId, writeBlob, writeJsonAtomic } from '../storage';
import { loadChatMeta, loadMessages } from './chats';
import { loadSettings } from './library';
import { hasKey } from '../providers/text';
import { digestSourceBatch, draftNovelSegment, planNovel, proofreadNovelWindow, reviseNovelSelection, summarizeNovelChapter } from '../novels/agent';
import { buildNovelExport } from '../novels/export';

export const novels = Router();
const active = new Set<string>();
const projectFile = (id: string) => path.join(dirs.novels, `${sanitizeId(id)}.json`);
const sourceDir = (id: string) => path.join(dirs.novels, sanitizeId(id));
const sourceFile = (id: string, chatId: string) => path.join(sourceDir(id), `${sanitizeId(chatId)}.json`);
const coverFile = (id: string) => path.join(sourceDir(id), 'cover.bin');

async function getProject(id: string): Promise<NovelProject> {
  const project = await readJson<NovelProject | null>(projectFile(id), null);
  if (!project) throw Object.assign(new Error('Novel not found.'), { status: 404 });
  return project;
}

async function saveProject(project: NovelProject): Promise<void> {
  project.updatedAt = Date.now();
  await writeJsonAtomic(projectFile(project.id), project);
}

async function guarded<T>(id: string, action: () => Promise<T>): Promise<T> {
  if (active.has(id)) throw Object.assign(new Error('Another novel action is running. Wait for it to finish.'), { status: 409 });
  active.add(id);
  try { return await action(); } finally { active.delete(id); }
}

async function novelConnection(project: NovelProject): Promise<TextConnection> {
  if (!(await hasKey('openrouter'))) throw Object.assign(new Error('Add an OpenRouter API key in Connections to use Novel Studio.'), { status: 400 });
  const settings = await loadSettings();
  const model = project.model.trim() || (settings.textConnection.provider === 'openrouter' ? settings.textConnection.model : '');
  if (!model) throw Object.assign(new Error('Select an OpenRouter model for this novel.'), { status: 400 });
  return { provider: 'openrouter', model, reasoningEffort: project.model ? undefined : settings.textConnection.reasoningEffort };
}

function hints(meta: ChatMeta, names: string[]): string[] {
  const text = `${meta.title} ${meta.summary ?? ''} ${meta.scenarioOverride ?? ''}`.toLowerCase();
  const rules: [RegExp, string][] = [
    [/mystery|secret|clue|detective|missing/, 'Mystery'],
    [/magic|kingdom|dragon|spell|quest/, 'Fantasy'],
    [/future|space|planet|android|cyber/, 'Science fiction'],
    [/love|heart|relationship|date/, 'Relationships'],
    [/fear|haunt|ghost|horror|nightmare/, 'Horror'],
    [/war|battle|soldier|fight|combat/, 'Action'],
    [/family|home|friend|school|office|work/, 'Character drama'],
  ];
  const found = rules.filter(([re]) => re.test(text)).map(([, label]) => label);
  if (names.length > 2) found.push('Ensemble');
  return [...new Set(found)].slice(0, 4);
}

novels.get('/novels/sources', async (_req, res) => {
  const metas = (await listJsonFiles<ChatMeta>(dirs.chats)).filter(m => m.id && m.title);
  const previews: NovelPreview[] = await Promise.all(metas.map(async (meta) => {
    const messages = await loadMessages(meta.id);
    const cast = [...new Set(messages.map(m => m.speaker.displayName).filter(Boolean))].slice(0, 12);
    return {
      chatId: meta.id, title: meta.title,
      kind: meta.groupId ? 'group' : meta.characterId ? 'solo' : 'scene',
      messageCount: messages.length, themes: hints(meta, cast), cast,
      summary: String(meta.summary ?? '').slice(0, 400),
    };
  }));
  previews.sort((a, b) => b.messageCount - a.messageCount);
  res.json(previews);
});

novels.get('/novels', async (_req, res) => {
  const rows = (await listJsonFiles<NovelProject>(dirs.novels)).filter(n => n.id && Array.isArray(n.chapters));
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json(rows.map(({ sourceNotes: _notes, sourceCanon: _sourceCanon, novelCanon: _novelCanon, chapters, ...rest }) => ({
    ...rest, chapterProgress: chapters.filter(c => c.status === 'complete').length,
    totalWords: chapters.reduce((n, c) => n + novelWordCount(c.text), 0),
  })));
});

novels.post('/novels', async (req, res) => {
  const ids = Array.isArray(req.body?.chatIds) ? [...new Set((req.body.chatIds as unknown[]).map(String))] : [];
  if (!ids.length || ids.length > 5) return res.status(400).json({ error: 'Choose one to five conversations.' });
  const id = randomUUID();
  const sources: NovelSource[] = [];
  const snapshots: { chatId: string; messages: ChatMessage[] }[] = [];
  for (const chatId of ids) {
    const meta = await loadChatMeta(chatId);
    const messages = await loadMessages(chatId);
    if (!messages.length) return res.status(400).json({ error: `“${meta.title}” has no messages yet.` });
    sources.push({ chatId, title: meta.title, kind: meta.groupId ? 'group' : meta.characterId ? 'solo' : 'scene', cursor: 0, total: messages.length });
    snapshots.push({ chatId, messages });
  }
  await fs.mkdir(sourceDir(id), { recursive: true });
  for (const { chatId, messages } of snapshots) await writeJsonAtomic(sourceFile(id, chatId), messages);
  const now = Date.now();
  const project: NovelProject = {
    id, title: String(req.body?.title || sources[0].title || 'Untitled novel').trim().slice(0, 160),
    author: String(req.body?.author || '').slice(0, 120), subtitle: '', description: '',
    genre: String(req.body?.genre || '').slice(0, 100), themes: String(req.body?.themes || '').slice(0, 500),
    tone: String(req.body?.tone || '').slice(0, 120), pointOfView: String(req.body?.pointOfView || 'Third person limited').slice(0, 120),
    tense: String(req.body?.tense || 'Past').slice(0, 40), styleGuide: String(req.body?.styleGuide || '').slice(0, 3000),
    instructions: String(req.body?.instructions || '').slice(0, 5000),
    chapterCount: Math.min(40, Math.max(1, Number(req.body?.chapterCount) || 12)),
    wordsPerChapter: Math.min(5000, Math.max(500, Number(req.body?.wordsPerChapter) || 2200)),
    model: String(req.body?.model || '').slice(0, 160), sources, sourceNotes: [], sourceCanon: '', novelCanon: '', chapters: [],
    typography: { ...DEFAULT_NOVEL_TYPOGRAPHY }, createdAt: now, updatedAt: now,
  };
  await saveProject(project);
  res.status(201).json(project);
});

novels.get('/novels/:id', async (req, res) => res.json(await getProject(req.params.id)));

novels.patch('/novels/:id', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    for (const field of ['title', 'author', 'subtitle', 'description', 'genre', 'themes', 'tone', 'pointOfView', 'tense', 'styleGuide', 'instructions', 'model'] as const) {
      if (typeof req.body?.[field] === 'string') (p as any)[field] = req.body[field].slice(0, field === 'instructions' ? 5000 : field === 'styleGuide' ? 3000 : 200);
    }
    if (typeof req.body?.chapterCount === 'number' && !p.chapters.length) p.chapterCount = Math.min(40, Math.max(1, Math.round(req.body.chapterCount)));
    if (typeof req.body?.wordsPerChapter === 'number') p.wordsPerChapter = Math.min(5000, Math.max(500, Math.round(req.body.wordsPerChapter)));
    if (req.body?.typography) p.typography = normalizeTypography(req.body.typography);
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.post('/novels/:id/source-step', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    const source = p.sources.find(s => s.cursor < s.total);
    if (!source) return p;
    const messages = await readJson<ChatMessage[]>(sourceFile(p.id, source.chatId), []);
    const { batch, next, offset } = nextSourceBatch(messages, source.cursor, 12000, 36, source.offset ?? 0);
    if (!batch.length) {
      source.cursor = next;
      source.offset = offset;
      await saveProject(p);
      return p;
    }
    const result = await digestSourceBatch(p, batch, await novelConnection(p));
    p.sourceNotes.push({ chatId: source.chatId, from: source.cursor, to: next, fromOffset: source.offset ?? 0, toOffset: offset, summary: result.summary });
    source.cursor = next;
    source.offset = offset;
    p.sourceCanon = result.canon;
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.post('/novels/:id/plan', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    if (p.sources.some(s => s.cursor < s.total)) throw Object.assign(new Error('Finish reading the selected conversations first.'), { status: 409 });
    if (p.chapters.some(c => c.text.trim())) throw Object.assign(new Error('This book already has prose. Edit its outline chapter by chapter.'), { status: 409 });
    const start = p.chapters.length + 1;
    if (start > p.chapterCount) return p;
    const plan = await planNovel(p, await novelConnection(p), start, Math.min(6, p.chapterCount - p.chapters.length));
    if (start === 1) { p.title = plan.title; p.description = plan.description; p.genre = plan.genre; p.themes = plan.themes; }
    p.chapters.push(...plan.chapters.map((c, i) => ({ id: randomUUID(), number: start + i, ...c,
      text: '', summary: '', status: 'planned' as const, segments: 0, updatedAt: Date.now() })));
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.patch('/novels/:id/chapters/:number', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    const number = Number(req.params.number);
    const chapter = p.chapters.find(c => c.number === number);
    if (!chapter) throw Object.assign(new Error('Chapter not found.'), { status: 404 });
    for (const field of ['title', 'brief', 'pov'] as const) if (typeof req.body?.[field] === 'string') chapter[field] = req.body[field].slice(0, field === 'brief' ? 1500 : 150);
    if (typeof req.body?.text === 'string' || req.body?.document) {
      if (typeof req.body?.text === 'string' && req.body.text.length > 250000) throw Object.assign(new Error('Chapter exceeds the editor limit.'), { status: 413 });
      const document = req.body?.document ? sanitizeNovelDoc(req.body.document) : proseToDoc(req.body.text);
      const text = novelDocText(document);
      const contentChanged = text !== chapter.text;
      chapter.document = document;
      chapter.text = text;
      if (contentChanged) {
        chapter.status = chapter.text.trim() ? 'summarizing' : 'planned';
        chapter.summary = ''; chapter.canonAfter = '';
        for (const later of p.chapters.filter(c => c.number > number && c.text.trim())) {
          later.summary = ''; later.canonAfter = ''; later.status = 'summarizing';
        }
        p.novelCanon = p.chapters.find(c => c.number === number - 1)?.canonAfter ?? '';
      }
    }
    chapter.updatedAt = Date.now();
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.post('/novels/:id/draft-step', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    const number = Number(req.body?.chapterNumber);
    const chapter = p.chapters.find(c => c.number === number);
    if (!chapter) throw Object.assign(new Error('Chapter not found.'), { status: 404 });
    if (p.chapters.some(c => c.number < number && c.status !== 'complete')) throw Object.assign(new Error('Finish the earlier chapters first to keep continuity.'), { status: 409 });
    if (chapter.status === 'complete') return p;
    const conn = await novelConnection(p);
    const segmentLimit = Math.min(16, Math.ceil(p.wordsPerChapter / 500) + 4);
    if (chapter.status === 'summarizing' || novelWordCount(chapter.text) >= p.wordsPerChapter * 0.9 || chapter.segments >= segmentLimit) {
      chapter.status = 'summarizing';
      await saveProject(p);
      const result = await summarizeNovelChapter(p, chapter, conn);
      chapter.summary = result.summary; chapter.canonAfter = result.canon;
      p.novelCanon = result.canon; chapter.status = 'complete'; chapter.updatedAt = Date.now();
      await saveProject(p);
      return p;
    }
    const segment = await draftNovelSegment(p, chapter, conn);
    const previousText = chapter.text;
    chapter.text = chapter.text ? `${chapter.text.trimEnd()}\n\n${segment}` : segment;
    chapter.document = appendProse(chapter.document ?? proseToDoc(previousText), segment);
    chapter.segments += 1; chapter.updatedAt = Date.now();
    chapter.status = novelWordCount(chapter.text) >= p.wordsPerChapter * 0.9 || chapter.segments >= segmentLimit ? 'summarizing' : 'drafting';
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.post('/novels/:id/proofread', async (req, res) => {
  const p = await getProject(req.params.id);
  const chapter = p.chapters.find(c => c.number === Number(req.body?.chapterNumber));
  if (!chapter) return res.status(404).json({ error: 'Chapter not found.' });
  const cursor = Math.max(0, Math.min(chapter.text.length, Number(req.body?.cursor) || 0));
  const end = Math.min(chapter.text.length, cursor + 10000);
  const passage = chapter.text.slice(cursor, end);
  if (!passage.trim()) return res.json({ edits: [], next: end, done: true });
  const edits = await proofreadNovelWindow(p, chapter, passage, await novelConnection(p));
  res.json({ edits, next: end, done: end >= chapter.text.length });
});

novels.post('/novels/:id/revise', async (req, res) => {
  const p = await getProject(req.params.id);
  const chapter = p.chapters.find(c => c.number === Number(req.body?.chapterNumber));
  if (!chapter) return res.status(404).json({ error: 'Chapter not found.' });
  const selection = String(req.body?.selection || '').slice(0, 8000);
  const instruction = String(req.body?.instruction || '').slice(0, 1500);
  if (!selection || !chapter.text.includes(selection) || !instruction) return res.status(400).json({ error: 'Select existing chapter text and describe the revision.' });
  const proposal = await reviseNovelSelection(p, chapter, selection, instruction, await novelConnection(p));
  res.json({ proposal });
});

novels.post('/novels/:id/cover', async (req, res) => {
  const project = await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    const encoded = String(req.body?.dataBase64 || '');
    if (encoded.length > 11_000_000) throw Object.assign(new Error('Cover image must be under 8 MB.'), { status: 413 });
    const match = encoded.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw Object.assign(new Error('Choose a PNG or JPEG cover.'), { status: 400 });
    const data = Buffer.from(match[2], 'base64');
    const png = data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (data.length > 8_000_000 || (match[1] === 'image/png' ? !png : !jpg)) throw Object.assign(new Error('Invalid cover image.'), { status: 400 });
    await writeBlob(coverFile(p.id), data);
    p.cover = { mime: match[1] as 'image/png' | 'image/jpeg', updatedAt: Date.now() };
    await saveProject(p);
    return p;
  });
  res.json(project);
});

novels.get('/novels/:id/cover', async (req, res) => {
  const p = await getProject(req.params.id);
  if (!p.cover) return res.status(404).end();
  res.type(p.cover.mime).send(await readBlob(coverFile(p.id)));
});

novels.get('/novels/:id/export/:format', async (req, res) => {
  const p = await getProject(req.params.id);
  const format = String(req.params.format);
  if (!['pdf', 'epub', 'docx'].includes(format)) return res.status(400).json({ error: 'Choose PDF, EPUB, or DOCX.' });
  if (!p.chapters.some(c => c.text.trim())) return res.status(400).json({ error: 'Write a chapter before exporting.' });
  const cover = p.cover ? await readBlob(coverFile(p.id)) : undefined;
  const out = await buildNovelExport(p, format as 'pdf' | 'epub' | 'docx', cover);
  const safe = p.title.trim().replace(/[^a-z0-9 -]/gi, '').replace(/\s+/g, '-').slice(0, 80) || 'novel';
  res.setHeader('Content-Disposition', `attachment; filename="${safe}.${format}"`);
  res.type(out.mime).send(out.bytes);
});

novels.delete('/novels/:id', async (req, res) => {
  await guarded(req.params.id, async () => {
    const p = await getProject(req.params.id);
    await fs.rm(sourceDir(p.id), { recursive: true, force: true });
    await fs.rm(projectFile(p.id), { force: true });
  });
  res.json({ ok: true });
});
