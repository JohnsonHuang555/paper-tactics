/**
 * Timing harness for the legal card queries (`npm run bench`).
 * Not part of `npm test`. Scenario: mid-game, 10 units, 8-card hand, seat 0
 * to act with 2 AP. Each case: 3 warm-up runs, then N timed runs; prints the
 * mean and median in ms. Results are recorded in CARD_ENGINE_IMPLEMENTATION.md §8.
 */
import { afterAll, it } from 'vitest';
import { getNextCardChoices, getPlayableCards } from '../../src/game';
import { enumerateLegalCardPlays } from '../../src/game/cards/legal-card-actions';
import type { CardId } from '../../src/game/config/ruleset';
import { P, RULES, cardBattle, cardId } from '../game/helpers';

type Spec = Parameters<typeof cardBattle>[0][number];
const units: Spec[] = [
  { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
  { id: 'I2', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
  { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 },
  { id: 'A2', owner: 0, type: 'ARCHER', x: 4, y: 1 },
  { id: 'C1', owner: 0, type: 'CAVALRY', x: 5, y: 2 },
  { id: 'C2', owner: 0, type: 'CAVALRY', x: 6, y: 1 },
  { id: 'e1', owner: 1, type: 'INFANTRY', x: 2, y: 3 },
  { id: 'e2', owner: 1, type: 'ARCHER', x: 4, y: 4 },
  { id: 'e3', owner: 1, type: 'CAVALRY', x: 6, y: 3 },
  { id: 'e4', owner: 1, type: 'INFANTRY', x: 1, y: 4 },
];
const hand: CardId[] = [
  'PINCER',
  'MARCH',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'MOBILIZE',
  'FORTIFY',
  'REPOSITION',
  'ASSAULT',
];
const s = cardBattle(units, hand);
const id = (d: CardId) => cardId(s, 0, d);
// No DOM / @types/node in this project's tsconfig: declare the two globals used here.
const host = globalThis as unknown as {
  performance: { now(): number };
  process: { version: string; stdout: { write(s: string): void } };
};
const now = () => host.performance.now();
const SAMPLES = 30;
const rows: string[] = [];

function measure(name: string, fn: () => unknown) {
  for (let i = 0; i < 3; i += 1) fn();
  const t: number[] = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    const a = now();
    fn();
    t.push(now() - a);
  }
  t.sort((x, y) => x - y);
  const mean = t.reduce((p, c) => p + c, 0) / t.length;
  const median = t[Math.floor(t.length / 2)] ?? 0;
  rows.push(
    `${name.padEnd(52)} mean ${mean.toFixed(2).padStart(8)} ms   median ${median.toFixed(2).padStart(8)} ms   n=${SAMPLES}`,
  );
}

it('legal card query timings', () => {
  measure('getPlayableCards', () => getPlayableCards(s, RULES, 0));
  for (const d of [
    'PINCER',
    'MARCH',
    'ARROW_VOLLEY',
    'CAVALRY_CHARGE',
    'MOBILIZE',
    'REPOSITION',
  ] as const) {
    measure(`enumerateLegalCardPlays ${d}`, () =>
      enumerateLegalCardPlays(s, RULES, 0, id(d), 'EXCLUSIVE'),
    );
  }
  measure('getNextCardChoices CAVALRY_CHARGE [unit, cell]', () =>
    getNextCardChoices(s, RULES, 0, id('CAVALRY_CHARGE'), 'EXCLUSIVE', [
      { kind: 'UNIT', unitId: 'C1' },
      { kind: 'CELL', position: P(5, 3) },
    ]),
  );
});

afterAll(() => {
  host.process.stdout.write(`\n[bench] node ${host.process.version}\n${rows.join('\n')}\n`);
});
