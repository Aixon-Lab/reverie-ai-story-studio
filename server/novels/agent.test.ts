import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NovelChapter, NovelProject } from '../../shared/novel';
import type { TextConnection } from '../../shared/types';
import { generateTextComplete } from '../providers/text';
import { draftNovelSegment, summarizeNovelChapter } from './agent';

vi.mock('../providers/text', () => ({ generateTextComplete: vi.fn() }));

const connection = { provider: 'openrouter', model: 'test/model' } as TextConnection;
const project = {
  title: 'The House', genre: 'Mystery', themes: 'Home', tone: 'Quiet', pointOfView: 'Third person limited', tense: 'Past',
  styleGuide: 'Concrete detail', instructions: 'Keep the letter', wordsPerChapter: 2200, chapterCount: 2,
  sourceCanon: 'Mara discovered a letter.', novelCanon: 'The key is missing.', sourceNotes: [], chapters: [],
} as unknown as NovelProject;

describe('novel agent continuity', () => {
  beforeEach(() => vi.mocked(generateTextComplete).mockReset());

  it('continues a long chapter through bounded summary calls', async () => {
    const chapter = { number: 1, title: 'Arrival', text: 'Mara walked home. '.repeat(2500) } as NovelChapter;
    vi.mocked(generateTextComplete)
      .mockResolvedValueOnce(JSON.stringify({ summary: 'Mara left the station.', canon: 'Mara is home.' }))
      .mockResolvedValueOnce(JSON.stringify({ summary: 'Mara left the station and opened the door.', canon: 'Mara is home and has opened the door.' }))
      .mockResolvedValueOnce(JSON.stringify({ summary: 'Mara entered the house.', canon: 'Mara is inside.' }));
    const result = await summarizeNovelChapter(project, chapter, connection);
    expect(result.canon).toBe('Mara is inside.');
    expect(generateTextComplete).toHaveBeenCalledTimes(3);
    const secondCall = vi.mocked(generateTextComplete).mock.calls[1];
    expect(secondCall[1][1].content).toContain('Mara left the station.');
    expect(secondCall[1][1].content).toContain('Mara is home.');
    for (const call of vi.mocked(generateTextComplete).mock.calls) {
      expect(call[1][1].content.length).toBeLessThan(28000);
      expect(call[0].provider).toBe('openrouter');
    }
  });

  it('writes a segment with prior canon and removes model em dashes', async () => {
    const chapter = { number: 1, title: 'Arrival', brief: 'Mara opens the door.', pov: 'Mara', text: '', segments: 0 } as NovelChapter;
    vi.mocked(generateTextComplete).mockResolvedValue(('Mara went in — the hall was empty. '.repeat(120)).trim());
    const prose = await draftNovelSegment(project, chapter, connection);
    expect(prose).not.toContain('—');
    expect(vi.mocked(generateTextComplete).mock.calls[0][1][1].content).toContain('Mara discovered a letter.');
  });
});
