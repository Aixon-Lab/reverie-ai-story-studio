/** A novel is local user data. Only these types and algorithms ship with the app. */
import type { NovelDocNode } from './novelDoc';
export interface NovelSource {
  chatId: string;
  title: string;
  kind: 'solo' | 'group' | 'scene';
  cursor: number;
  /** Character offset when one message is longer than a source batch. */
  offset?: number;
  total: number;
}

export interface NovelSourceNote {
  chatId: string;
  from: number;
  to: number;
  fromOffset?: number;
  toOffset?: number;
  summary: string;
}

export interface NovelChapter {
  id: string;
  number: number;
  title: string;
  brief: string;
  pov: string;
  text: string;
  document?: NovelDocNode;
  summary: string;
  canonAfter?: string;
  status: 'planned' | 'drafting' | 'summarizing' | 'complete';
  segments: number;
  updatedAt: number;
}

export interface NovelTypography {
  font: 'serif' | 'modern' | 'sans';
  fontSize: number;
  lineHeight: number;
  marginMm: number;
  paragraph: 'indent' | 'spaced';
  pageSize: 'a5' | 'letter' | 'a4';
  chapterAlign: 'left' | 'center';
}

export const DEFAULT_NOVEL_TYPOGRAPHY: NovelTypography = {
  font: 'serif', fontSize: 11, lineHeight: 1.5, marginMm: 20,
  paragraph: 'indent', pageSize: 'a5', chapterAlign: 'center',
};

export interface NovelProject {
  id: string;
  title: string;
  author: string;
  subtitle: string;
  description: string;
  genre: string;
  themes: string;
  tone: string;
  pointOfView: string;
  tense: string;
  styleGuide: string;
  instructions: string;
  chapterCount: number;
  wordsPerChapter: number;
  /** Empty inherits the main model when it is on OpenRouter. */
  model: string;
  sources: NovelSource[];
  sourceNotes: NovelSourceNote[];
  sourceCanon: string;
  novelCanon: string;
  chapters: NovelChapter[];
  typography: NovelTypography;
  cover?: { mime: 'image/png' | 'image/jpeg'; updatedAt: number };
  createdAt: number;
  updatedAt: number;
}

export interface NovelPreview {
  chatId: string;
  title: string;
  kind: NovelSource['kind'];
  messageCount: number;
  themes: string[];
  cast: string[];
  summary: string;
}

export type NovelListItem = Omit<NovelProject, 'sourceNotes' | 'sourceCanon' | 'novelCanon' | 'chapters'> & {
  chapterProgress: number;
  totalWords: number;
};

export function novelWordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Bounded transcript slice for one model call, preserving whole messages. */
export function nextSourceBatch<T extends { text: string }>(
  messages: T[], cursor: number, maxChars = 12000, maxMessages = 36, offset = 0,
): { batch: T[]; next: number; offset: number } {
  const batch: T[] = [];
  let size = 0;
  let next = Math.max(0, cursor);
  let at = Math.max(0, offset);
  while (next < messages.length && batch.length < maxMessages) {
    const item = messages[next];
    const left = maxChars - size;
    if (left <= 0) break;
    const text = item.text.slice(at, at + left);
    if (text) batch.push({ ...item, text });
    size += text.length;
    at += text.length;
    if (at >= item.text.length) { next += 1; at = 0; }
    else break;
    if (size >= maxChars) break;
  }
  return { batch, next, offset: at };
}

/** No loose CSS values are ever interpolated into an EPUB or HTML export. */
export function normalizeTypography(input: Partial<NovelTypography> | null | undefined): NovelTypography {
  const d = DEFAULT_NOVEL_TYPOGRAPHY;
  return {
    font: ['serif', 'modern', 'sans'].includes(String(input?.font)) ? input!.font! : d.font,
    fontSize: Math.min(18, Math.max(8, Number(input?.fontSize) || d.fontSize)),
    lineHeight: Math.min(2.2, Math.max(1.1, Number(input?.lineHeight) || d.lineHeight)),
    marginMm: Math.min(35, Math.max(10, Number(input?.marginMm) || d.marginMm)),
    paragraph: input?.paragraph === 'spaced' ? 'spaced' : 'indent',
    pageSize: input?.pageSize === 'letter' || input?.pageSize === 'a4' ? input.pageSize : 'a5',
    chapterAlign: input?.chapterAlign === 'left' ? 'left' : 'center',
  };
}
