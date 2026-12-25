import { describe, expect, it } from 'vitest';
import { LookGate, applyChanges, parseSearch, scoreText, snippet, threadTitle, wordDiff } from './assistant';

const feed = (text: string, size: number) => {
  const gate = new LookGate(); let shown = '';
  for (let i = 0; i < text.length; i += size) shown += gate.push(text.slice(i, i + size));
  return { gate, shown: shown + gate.flush() };
};

describe('lookups inside a streamed reply', () => {
  it.each([1, 2, 5, 500])('never shows markup, however the stream is cut (%i at a time)', (size) => {
    const { gate, shown } = feed('Let me check.\n<look>\n{"do":"search","query":"a } b \\" c"}\n{"do":"chat","chat":"x","around":4}\n</look>made up results', size);
    expect(shown).toBe('Let me check.\n');
    expect(gate.closed).toBe(true);
    expect(gate.requests()).toEqual([{ do: 'search', query: 'a } b " c' }, { do: 'chat', chat: 'x', around: 4 }]);
  });
  it.each([1, 3, 500])('passes an ordinary answer through whole, even one that uses < (%i at a time)', (size) => {
    const text = 'She is 5 < 6 and <lo';
    const { gate, shown } = feed(text, size);
    expect(shown).toBe(text); expect(gate.looking).toBe(false);
  });
  it('reads a lookup that was never closed and skips a broken line', () => {
    expect(feed('<look>{"do":"chats"} {bad} {"do":"world"', 4).gate.requests()).toEqual([{ do: 'chats' }]);
  });
});

describe('changing only the tagged part', () => {
  const reply = 'I open the ledger. "The $150,000 intercept cleared it," I say. *My hand shakes.* It doesn’t prove more — not yet.';
  it('leaves every other character alone', () => {
    const { text, problems } = applyChanges(reply, [{ find: '$150,000', replace: '$200,000' }]);
    expect(problems).toEqual([]);
    expect(text).toBe(reply.replace('$150,000', '$200,000'));
  });
  it('finds a passage retyped with plain quotes and dashes', () => {
    expect(applyChanges(reply, [{ find: "It doesn't prove more - not yet.", replace: 'It proves plenty.' }]).text).toMatch(/\* It proves plenty\.$/);
  });
  it('does not read a dollar sign in the new words as a pattern', () => {
    expect(applyChanges('a b', [{ find: 'b', replace: "$& $1 $'" }]).text).toBe("a $& $1 $'");
  });
  it('changes nothing when a passage is missing, ambiguous or overlaps', () => {
    for (const c of [[{ find: 'the pound', replace: 'x' }], [{ find: 'I ', replace: 'We ' }], [{ find: 'My hand', replace: 'x' }, { find: 'hand shakes', replace: 'y' }], [{ find: ' ', replace: 'x' }]]) {
      const r = applyChanges(reply, c); expect(r.text).toBe(reply); expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it('changes every mention when asked to', () => {
    expect(applyChanges('Ann saw Ann.', [{ find: 'Ann', replace: 'Bea', all: true }]).text).toBe('Bea saw Bea.');
  });
  it('shows a diff that rebuilds both versions', () => {
    const after = reply.replace('$150,000', '$200,000').replace('shakes', 'is still');
    const parts = wordDiff(reply, after);
    expect(parts.filter((p) => p.kind !== 'new').map((p) => p.text).join('')).toBe(reply);
    expect(parts.filter((p) => p.kind !== 'cut').map((p) => p.text).join('')).toBe(after);
    expect(parts.find((p) => p.kind === 'cut')!.text).toBe('$150,000');
  });
});

describe('searching', () => {
  it('finds other forms of a word and prefers the exact phrase', () => {
    const q = parseSearch('where are the green jackets');
    expect(scoreText('She left her green jacket here.', q)).toBeGreaterThan(scoreText('A jacket.', q));
    expect(scoreText('Nothing here.', q)).toBe(0);
    expect(scoreText('the brass key', parseSearch('brass key'))).toBeGreaterThan(scoreText('a key of old brass', parseSearch('brass key')));
  });
  it('keeps short words whole and works outside English', () => {
    expect(scoreText('A capable person', parseSearch('cap'))).toBe(0);
    expect(scoreText('Elle est allée au café', parseSearch('cafe'))).toBeGreaterThan(0);
    expect(scoreText('彼女は鍵を持っている', parseSearch('鍵'))).toBeGreaterThan(0);
  });
  it('shows the part that matched', () => {
    expect(snippet(`${'before '.repeat(200)}the brass key ${'after '.repeat(200)}`, parseSearch('brass key'), 120)).toContain('brass key');
  });
  it('titles a thread from its first question', () => {
    expect(threadTitle('word '.repeat(40))).toMatch(/^(word ?)+…$/); expect(threadTitle('  ')).toBe('New thread');
  });
});
