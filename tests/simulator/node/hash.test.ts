/** Phase 1D.2: the pure SHA-256 must equal Node's crypto on every UTF-8 class. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashJson, sha256Hex, uint32Of } from '../../../src/game/simulator/hash';

const node = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('pure SHA-256', () => {
  it.each([
    ['empty', ''],
    ['abc', 'abc'],
    ['two blocks', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'],
    [
      '55 / 56 / 64 byte padding edges',
      'x'.repeat(55) + '|' + 'y'.repeat(56) + '|' + 'z'.repeat(64),
    ],
    ['2-byte UTF-8', 'é ñ ß'],
    ['3-byte UTF-8', '紙上談兵'],
    ['4-byte UTF-8 (surrogate pair)', '🀄🂡'],
    ['lone high surrogate at the end', 'a\ud800'],
    ['lone high surrogate before a letter', '\ud800b'],
    ['lone low surrogate', '\udc00'],
    ['long', 'q'.repeat(100_000)],
  ])('%s', (_n, s) => {
    expect(sha256Hex(s)).toBe(node(s));
  });

  it('hashJson is key-order independent; uint32Of reads the first 32 bits', () => {
    expect(hashJson({ a: 1, b: [2, { c: 3 }] })).toBe(hashJson({ b: [2, { c: 3 }], a: 1 }));
    expect(uint32Of('ffffffff00')).toBe(0xffffffff);
    expect(uint32Of('0000000a')).toBe(10);
  });
});
