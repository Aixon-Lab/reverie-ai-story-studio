import { describe, expect, it } from 'vitest';
import { nextSourceBatch, normalizeTypography } from './novel';
import { appendProse, novelDocHtml, novelDocText, proseToDoc, sanitizeNovelDoc } from './novelDoc';

describe('novel source batching', () => {
  it('reads a message longer than the context budget without dropping its tail', () => {
    const messages = [{ text: 'A'.repeat(90) }, { text: 'B'.repeat(25) }];
    let cursor = 0; let offset = 0; const pieces: string[] = [];
    for (let step = 0; step < 10 && cursor < messages.length; step++) {
      const batch = nextSourceBatch(messages, cursor, 30, 2, offset);
      pieces.push(...batch.batch.map(m => m.text));
      cursor = batch.next; offset = batch.offset;
    }
    expect(cursor).toBe(messages.length);
    expect(pieces.join('')).toBe(messages.map(m => m.text).join(''));
  });

  it('bounds typography values before export', () => {
    expect(normalizeTypography({ fontSize: 300, marginMm: -8, font: 'javascript:bad' as any })).toMatchObject({ fontSize: 18, marginMm: 10, font: 'serif' });
  });
});

describe('novel document', () => {
  it('preserves text as draft segments are added', () => {
    const doc = appendProse(proseToDoc('First scene.\n\nSecond beat.'), 'Third beat.');
    expect(novelDocText(doc)).toBe('First scene.\n\nSecond beat.\n\nThird beat.');
  });

  it('drops unsafe markup and escapes text in EPUB output', () => {
    const doc = sanitizeNovelDoc({ type: 'doc', content: [
      { type: 'script', text: 'alert(1)' },
      { type: 'paragraph', attrs: { textAlign: 'center', onclick: 'bad' }, content: [
        { type: 'text', text: '<img src=x onerror=alert(1)>', marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'javascript:bad' } }] },
      ] },
    ] });
    const html = novelDocHtml(doc);
    expect(html).toContain('&lt;img');
    expect(html).toContain('<strong>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
  });
});
