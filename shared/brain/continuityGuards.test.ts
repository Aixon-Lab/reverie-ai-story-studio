import { describe, it, expect } from 'vitest';
import { emptyBrain } from './defaults';
import { holdEvents, holdRecentTurns } from './working';
import { evidencedWitnesses } from './witnesses';
import { transcriptWindows } from './transcriptWindows';
import { estimateTokens } from '../engine/tokens';
import { currentSourceView } from './sourceView';
import type { ChatMessage } from '../types';

describe('fresh scene cues', () => {
  it('keeps a constraint at the end of a long turn', () => {
    const brain = emptyBrain('chat', 'a', 'Aster', 1);
    holdRecentTurns(brain, [{ speaker: 'Player', text: 'The rain falls. '.repeat(100) + 'Aster does not know Bellamy.' }], 2, () => 'slot');
    expect(brain.working?.[0].gist).toContain('Aster does not know Bellamy.');
  });
  it('replaces stale snippets and protects recent turns from recalled events', () => {
    const brain = emptyBrain('chat', 'a', 'Aster', 1);
    let id = 0;
    const next = () => String(++id);
    holdRecentTurns(brain, [{ speaker: 'Player', text: 'Aster never met Bellamy.' }], 2, next);
    holdEvents(brain, Array.from({ length: 4 }, (_, i) => ({ gist: `Old event ${i}`, actors: [], salience: 0.99 })), 3, next);
    expect(brain.working?.some(s => s.gist.includes('never met'))).toBe(true);
    holdRecentTurns(brain, [{ speaker: 'Player', text: 'Correction: Aster met Bellamy today.' }], 4, next);
    expect(brain.working?.some(s => s.gist.includes('never met'))).toBe(false);
    expect(brain.working?.[0].gist).toContain('met Bellamy today');
  });
});

describe('witness evidence', () => {
  it.each(['Bellamy was discussed while absent.', 'Bellamy did not see the letter.', 'If Bellamy saw the letter, he would know.', 'Bellamy saw the letter?'])('does not infer witnessing from %s', text => {
    expect(evidencedWitnesses([{ name: 'Bellamy', messageId: 'm', quote: text }], [{ id: 'm', speaker: 'Player', text, isUser: true }])).toEqual([]);
  });
  it('requires an exact source quotation for explicit access', () => {
    const text = 'Bellamy saw Aster burn the letter.';
    const turns = [{ id: 'm', speaker: 'Player', text, isUser: true }];
    expect(evidencedWitnesses([{ name: 'Bellamy', messageId: 'm', quote: text }], turns)).toEqual(['Bellamy']);
    expect(evidencedWitnesses([{ name: 'Bellamy', messageId: 'wrong', quote: text }], turns)).toEqual([]);
    expect(evidencedWitnesses([{ name: 'Bellamy', messageId: 'm', quote: 'Bellamy saw the murder.' }], turns)).toEqual([]);
  });
});

describe('bounded consolidation of enormous messages', () => {
  it('splits without losing text or source IDs', () => {
    const turn = { id: 'source', speaker: 'Player', isUser: true, text: 'The letter belongs to Aster. 雨🌧️ '.repeat(1500) };
    const windows = transcriptWindows([turn], 1000);
    expect(windows.length).toBeGreaterThan(1);
    expect(windows.flat().map(t => t.text).join('')).toBe(turn.text);
    expect(windows.flat().every(t => t.id === turn.id)).toBe(true);
    for (const window of windows) expect(window.reduce((n, t) => n + estimateTokens(t.text) + estimateTokens(`[id=${t.id}] ${t.speaker}: `) + 12, 0)).toBeLessThanOrEqual(1000);
  });
  it('does not invent capacity when the encoder has no room', () => {
    expect(() => transcriptWindows([], 0)).toThrow(/Insufficient context/);
  });
});

describe('memory provenance on branches', () => {
  it('excludes invalid source memories and derived beliefs without deleting the stored mind', () => {
    const brain = emptyBrain('branch', 'a', 'Aster', 1);
    brain.nodes = {
      episode: { id: 'episode', sourceChatId: 'parent', sourceMessageIds: ['m1'], sourceMessageRevisions: { m1: 0 } },
      derived: { id: 'derived', warrant: { evidence: ['episode'] } },
    } as any;
    const message = { id: 'm1', revision: 0, text: 'Aster meets Bellamy.' } as ChatMessage;
    expect(Object.keys(currentSourceView(brain, [message]).nodes)).toHaveLength(2);
    expect(Object.keys(currentSourceView(brain, [{ ...message, revision: 1 }]).nodes)).toHaveLength(0);
    expect(Object.keys(currentSourceView(brain, [{ ...message, hiddenFromPrompt: true }]).nodes)).toHaveLength(0);
    expect(Object.keys(currentSourceView(brain, []).nodes)).toHaveLength(0);
    expect(Object.keys(brain.nodes)).toHaveLength(2);
  });
});
