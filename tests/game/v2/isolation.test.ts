import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { V1_2_BASELINE, V1_3, V1_4_PLAYTEST } from '../../../src/game/config';
import { bindMatch, V1_ADAPTER, V2_ADAPTER } from '../../../src/game/engine-adapter';
import { createBattle } from '../../../src/game/engine/apply-action';
import { rulesetContentHash } from '../../../src/game/simulator/rulesets';
import { isRulesetV2 } from '../../../src/game/v2/config/ruleset-v2';
import { V2_CORE_TEST } from '../../../src/game/v2/config/decks';
import { createBattleV2 } from '../../../src/game/v2/engine/apply';
import { R, standardSetup, must } from './helpers';

describe('V1 / V2 isolation', () => {
  it('V1 ruleset content hashes are unchanged (recorded on main 0376fe1 before V2-B)', () => {
    expect(rulesetContentHash(V1_2_BASELINE)).toBe(
      '99f6272568eee7162af068612ca9e3bd937c1a849693abaa714a44f907e21e6f',
    );
    expect(rulesetContentHash(V1_3)).toBe(
      '6a4aa5bc2d1f6c3c734ba3c0ebe27e8cd7ffadacaba3ef1c35664256a3ffb76c',
    );
    expect(rulesetContentHash(V1_4_PLAYTEST)).toBe(
      'ddd4b44d10ccb2206e0f1b7c10543a7f4c47adbc76ea41999fc06d24617f8794',
    );
    for (const r of [V1_2_BASELINE, V1_3, V1_4_PLAYTEST]) {
      expect('family' in r).toBe(false);
      expect(isRulesetV2(r)).toBe(false);
    }
    expect(isRulesetV2(R)).toBe(true);
  });

  it('bindMatch pairs rules, state and engine of one family; mixing throws', () => {
    const v1 = createBattle(V1_3, { ...standardSetup(), units: standardSetup().units });
    const v2 = createBattleV2(R, standardSetup(), { deck: V2_CORE_TEST });
    if (!v1.ok || !v2.ok) throw new Error('setup');
    expect(bindMatch(V1_3, v1.state).adapter).toBe(V1_ADAPTER);
    expect(bindMatch(R, v2.state).adapter).toBe(V2_ADAPTER);
    expect(() => bindMatch(R, v1.state)).toThrow();
    expect(() => bindMatch(V1_3, v2.state)).toThrow();
    // the same JSON action means different things per family: V1 needs a mode, V2 rejects it
    const card = must(v2.state.players[0].hand[0]);
    const v2Shape = { type: 'PLAY_CARD', seat: 0, cardInstanceId: card.id, params: {} };
    expect(V1_ADAPTER.applyAction(V1_3, v1.state, v2Shape).ok).toBe(false);
    expect(V2_ADAPTER.applyAction(R, v2.state, { ...v2Shape, mode: 'EXCLUSIVE' }).ok).toBe(false);
    expect(V2_ADAPTER.applyAction(R, v2.state, { type: 'END_TURN', seat: 0 }).ok).toBe(true);
    expect(
      V2_ADAPTER.applyTimeout(R, v2.state, {
        type: 'TIMEOUT',
        matchId: 'm-v2',
        turnNumber: 1,
        seat: 0,
      }).ok,
    ).toBe(true);
    expect(V1_ADAPTER.createBattle(V1_3, standardSetup()).ok).toBe(true);
    expect(V2_ADAPTER.createBattle(R, standardSetup()).ok).toBe(false); // default deck not implemented yet
  });

  it('import boundaries: V2 never imports V1 engine / cards / turn / AI; V1 never imports V2', () => {
    const root = resolve(__dirname, '../../../src/game');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(root);
    const v2 = join(root, 'v2');
    const forbiddenForV2 = [
      'engine',
      'cards',
      'turn',
      'ai',
      'simulator',
      'match',
      'replay',
      'experiment',
      'view',
    ].map((d) => join(root, d));
    const allowedV1Engine = [join(root, 'engine/lone-king.ts')];
    const problems: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from '(\.[^']+)'/g)) {
        const target = resolve(dirname(f), m[1] ?? '') + '.ts';
        const inV2 = f.startsWith(v2 + '/');
        if (
          inV2 &&
          forbiddenForV2.some((d) => target.startsWith(d + '/')) &&
          !allowedV1Engine.includes(target)
        ) {
          problems.push(`${f} → ${m[1]}`);
        }
        if (!inV2 && !f.endsWith('engine-adapter.ts') && target.startsWith(v2 + '/'))
          problems.push(`${f} → ${m[1]}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
