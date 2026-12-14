import { it, expect } from 'vitest';
import { clanFor, opponent } from '../../../src/features/match/ui/model/clans';

it.each(['cat', 'dog'] as const)(
  'keeps %s on seat zero and assigns the other clan to seat one',
  (first) => {
    const second = clanFor(first, 1);
    expect(clanFor(first, 0)).toBe(first);
    expect(second).not.toBe(first);
    expect(opponent(second)).toBe(first);
  },
);
