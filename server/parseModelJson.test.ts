import { describe, expect, it } from 'vitest';
import { parseModelJson } from './lib/parseModelJson';

describe('parseModelJson', () => {
  it('keeps everything when the model closes one bracket too many', () => {
    expect(parseModelJson('{"people":[{"name":"Ann","deed":{"what":"left","weight":2}}},{"name":"Bea"}],"threads":[1]}'))
      .toEqual({ people: [{ name: 'Ann', deed: { what: 'left', weight: 2 } }, { name: 'Bea' }], threads: [1] });
  });
  it('closes an object the model forgot to close', () => {
    expect(parseModelJson('{"a":[{"b":1],"c":2}')).toEqual({ a: [{ b: 1 }], c: 2 });
  });
  it('leaves brackets and curly quotes inside speech alone', () => {
    expect(parseModelJson('{"a":"“Go }] on,” they said."}')).toEqual({ a: '“Go }] on,” they said.' });
  });
  it('still accepts curly quotes used as syntax, and still refuses prose', () => {
    expect(parseModelJson('{“a”: 1}')).toEqual({ a: 1 });
    expect(() => parseModelJson('Sorry, no.')).toThrow();
  });
});
