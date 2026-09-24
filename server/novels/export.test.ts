import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import type { NovelProject } from '../../shared/novel';
import { DEFAULT_NOVEL_TYPOGRAPHY } from '../../shared/novel';
import { proseToDoc } from '../../shared/novelDoc';
import { buildNovelExport } from './export';

const project: NovelProject = {
  id: '00000000-0000-0000-0000-000000000001', title: 'The Garden Ledger', subtitle: 'A story', author: 'A. Writer',
  description: '', genre: 'Mystery', themes: 'Trust', tone: 'Quiet', pointOfView: 'Third person', tense: 'Past',
  styleGuide: '', instructions: '', chapterCount: 1, wordsPerChapter: 1000, model: '',
  sources: [], sourceNotes: [], sourceCanon: '', novelCanon: '',
  chapters: [{ id: 'c1', number: 1, title: 'A Door Opens', brief: '', pov: 'Third person', text: 'A first paragraph.\n\nA second paragraph.',
    document: proseToDoc('A first paragraph.\n\nA second paragraph.'), summary: '', status: 'complete', segments: 1, updatedAt: 1 }],
  typography: { ...DEFAULT_NOVEL_TYPOGRAPHY }, createdAt: 1, updatedAt: 1,
};

describe('book export', () => {
  it('makes an EPUB 3 archive with the required uncompressed mimetype, navigation, and chapter', async () => {
    const out = await buildNovelExport(project, 'epub');
    expect(out.mime).toBe('application/epub+zip');
    expect(out.bytes.subarray(0, 2).toString()).toBe('PK');
    const zip = await JSZip.loadAsync(out.bytes);
    expect(await zip.file('mimetype')!.async('string')).toBe('application/epub+zip');
    expect(await zip.file('OEBPS/nav.xhtml')!.async('string')).toContain('chapter-1.xhtml');
    expect(await zip.file('OEBPS/chapter-1.xhtml')!.async('string')).toContain('A second paragraph.');
    expect(await zip.file('OEBPS/content.opf')!.async('string')).toContain('properties="nav"');
    expect(out.bytes.toString('utf8', 38, 58)).toBe('application/epub+zip');
  });

  it('makes readable PDF and DOCX containers', async () => {
    const pdf = await buildNovelExport(project, 'pdf');
    expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    const word = await buildNovelExport(project, 'docx');
    const zip = await JSZip.loadAsync(word.bytes);
    expect(zip.file('word/document.xml')).toBeTruthy();
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('A Door Opens');
    expect(xml).toContain('A second paragraph.');
  });
});
