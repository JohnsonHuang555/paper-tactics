import { describe, expect, it } from 'vitest';
import snapshotText from '../../../fixtures/ruleset/v1.2-baseline.json?raw';
import * as api from '../../../src/game';
import { DEFAULT_RULESET, V1_2_BASELINE, V1_3, type UnitType } from '../../../src/game';

interface Snapshot {
  version: string;
  board: { width: number; height: number };
  units: Record<UnitType, { hp: number; baseDamage: number; cost: number; maxCount: number }>;
  counters: [UnitType, UnitType, number][];
  army: { budget: number; maxNonKingUnits: number };
  deck: Record<string, number>;
  cardAp: Record<string, number>;
  turn: Record<string, number>;
  draw: { noProgressTurnLimit: number; totalTurnLimit: number; progressMode: string };
  afk: { consecutiveAfkTimeoutLimit: number };
  tacticalConversion: { enabled: boolean; apCost: number; perTurn: number };
}
const PY = JSON.parse(snapshotText) as Snapshot;
const R = V1_2_BASELINE;

describe('TypeScript v1.2-baseline == Python rulesets.py snapshot', () => {
  it('version and board', () => {
    expect(R.version).toBe(PY.version);
    expect(R.version).toBe('v1.2-baseline');
    expect(R.board).toEqual(PY.board);
    // Phase 1E: new matches default to v1.3 (= v1.2-baseline + lone-king countdown);
    // v1.2-baseline itself is unchanged and still matches the Python snapshot.
    expect(DEFAULT_RULESET).toBe(V1_3);
  });
  it('units', () => {
    for (const t of ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const) {
      const u = R.units[t];
      expect({ hp: u.hp, baseDamage: u.baseDamage, cost: u.cost, maxCount: u.maxCount }).toEqual(
        PY.units[t],
      );
    }
  });
  it('counters', () => {
    const ts: [string, string, number][] = [];
    for (const [a, row] of Object.entries(R.counters))
      for (const [t, b] of Object.entries(row)) ts.push([a, t, b]);
    expect(ts.sort()).toEqual([...PY.counters].sort());
  });
  it('army: 6 non-king units = 7 units including the king', () => {
    expect(R.army.budget).toBe(PY.army.budget);
    expect(R.army.maxUnits - R.army.kingCount).toBe(PY.army.maxNonKingUnits);
  });
  it('deck: 30 cards, 10 types, counts and AP', () => {
    const counts = Object.fromEntries(Object.entries(R.cards).map(([k, v]) => [k, v.count]));
    const ap = Object.fromEntries(Object.entries(R.cards).map(([k, v]) => [k, v.actionPoints]));
    expect(counts).toEqual(PY.deck);
    expect(ap).toEqual(PY.cardAp);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(30);
    expect(Object.keys(counts)).toHaveLength(10);
  });
  it('turn, draw, AFK, tactical conversion', () => {
    for (const k of [
      'actionPoints',
      'firstTurnActionPoints',
      'initialHand',
      'drawPerTurn',
      'firstTurnDraw',
      'handLimit',
      'turnSeconds',
    ] as const) {
      expect(R.turn[k], k).toBe(PY.turn[k]);
    }
    expect(R.draw).toEqual(PY.draw);
    expect(R.afk).toEqual(PY.afk);
    expect({
      enabled: R.tacticalConversion.enabled,
      apCost: R.tacticalConversion.apCost,
      perTurn: R.tacticalConversion.perTurn,
    }).toEqual(PY.tacticalConversion);
    expect(R.turn.maxMovesPerUnit).toBe(1);
    expect(R.turn.maxAttacksPerUnit).toBe(1);
  });
  it('movement / range parameters required by GAME_RULES', () => {
    expect(R.units.CAVALRY.movement.normal.maxDistance).toBe(3);
    expect(R.units.CAVALRY.movement.gallop?.maxDistance).toBe(4);
    expect(R.units.ARCHER.attack).toMatchObject({ minDistance: 2, maxDistance: 3 });
    expect(R.deployment).toMatchObject({ kingRow: [0, 6], durationSeconds: 60, revealSeconds: 3 });
    expect(R.shields).toEqual({ fortifyExclusive: 2, fortifyGeneric: 1 });
  });
  it('ruleset is deeply frozen', () => {
    expect(Object.isFrozen(R)).toBe(true);
    expect(Object.isFrozen(R.units.KING)).toBe(true);
    expect(Object.isFrozen(R.units.CAVALRY.movement.normal)).toBe(true);
    expect(() => {
      (R.units.KING as { hp: number }).hp = 99;
    }).toThrow(TypeError);
    expect(R.units.KING.hp).toBe(4);
  });
});

describe('public API boundary', () => {
  it('exports exactly the intended runtime functions', () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        'DEFAULT_RULESET',
        'FORMAL_RULESETS',
        'PLAYTEST_RULESETS',
        'V1_2_BASELINE',
        'V1_3',
        'V1_4_PLAYTEST',
        'getPlaytestRuleset',
        'getShippedRuleset',
        'applyAction',
        'applyTimeout',
        'createBattle',
        'getAvailableCardModes',
        'getLoneKingCountdowns',
        'getFormalRuleset',
        'getLegalCardDestinations',
        'getLegalCardTargets',
        'getNextCardChoices',
        'getPlayableCards',
        'isPrivateEvent',
        'projectEventsForPlayer',
        'validateCardAction',
        'calculateDamage',
        'chebyshevDistance',
        'comparePositions',
        'getAttackProfile',
        'getCounterBonus',
        'getDiagonalNeighbors',
        'getEightDirectionNeighbors',
        'getExecutableAttackTargets',
        'getExecutableMoves',
        'getFirstZoneOfControlStop',
        'getLegalAttackTargets',
        'getLegalMoves',
        'getMovementPath',
        'getOrthogonalNeighbors',
        'getStraightLinePath',
        'getThreatenedCells',
        'getUnitAt',
        'getUnitById',
        'getZoneOfControlCells',
        'isInEnemyZoneOfControl',
        'isInsideBoard',
        'isOccupied',
        'isSamePosition',
        'isTargetInAttackRange',
        'manhattanDistance',
        'parseAction',
        'resolveMovementProfile',
        'resolveVictory',
        'validateAction',
        'validateGameState',
        'validateMovementPath',
        // Phase 1C
        'DEFAULT_REPLAY_LIMITS',
        // Phase 1D.1
        'STRATEGY_IDS',
        'chooseAgentAction',
        'createAgentRandomState',
        'createStrategy',
        'createStrategyConfig',
        'getStrategyConfig',
        // Phase 1D.1a
        'AI_POLICY_VERSION',
        'validateStrategyConfigForRules',
        'ENGINE_VERSION',
        'FORMATION_PRESETS',
        'FORMATION_PRESET_IDS',
        'REPLAY_SCHEMA_VERSION',
        'applyMatchAction',
        'applyMatchSystemCommand',
        'createAgentContext',
        'createMatch',
        'enumerateLegalArmies',
        'getMatchStateVersion',
        'parseReplay',
        'projectPlayerState',
        'recordStep',
        'replayGame',
        'serializeReplay',
        'startReplay',
        'validateCompleteDeployment',
        'validateMatchState',
        'validatePartialDeployment',
      ].sort(),
    );
  });
  it('unsafe primitives are not public', () => {
    for (const name of [
      'computeDamage',
      'resolveDamage',
      'grantShield',
      'planMovement',
      'createBattleState',
      'nextOwnTurnForTesting',
      'deepFreeze',
      // Phase 1B: no arbitrary draw / hand / AP / turn / RNG / effect primitives.
      'atomicMove',
      'atomicAttack',
      'atomicShield',
      'drawCards',
      'discardCards',
      'createDeck',
      'shuffleDeck',
      'reshuffleDiscardPile',
      'startTurn',
      'completeTurn',
      'resolvePlayCard',
      'resolvePlayCardInContext',
      'enumerateLegalCardPlays',
      'nextUint32',
      'randomInt',
      'deriveSeatRngState',
      'shuffle',
      // Phase 1C: no direct deployment / id / first-seat / battle-version primitives
      'resolveDeploymentAction',
      'autoCompleteSeat',
      'createUnits',
      'makeDeployedUnit',
      'deploymentUnitId',
      'deploymentUnitIdValue',
      'deriveFirstSeat',
      'createBattleAtVersion',
      'autoCompletePlacements',
      'chooseAdditions',
      // Phase 1C.1: the trusted query internals are never public (no fast path / skip-validation API)
      'checkTurnContext',
      'executableMovesInContext',
      'executableAttackTargetsInContext',
      'legalCardPlaysInContext',
      'checkPlacement',
      'checkMove',
      'checkLock',
      'checkPreset',
      'checkAutoComplete',
      'checkIdCapacity',
      'validateMatchStateStructure',
      // Phase 1D.1: search / sandbox internals and engine fast paths stay private
      'buildSyntheticBattle',
      'sandboxApply',
      'sandboxLegalActions',
      'enumerateBattleActions',
      'resolveBasicActionInContext',
      'resolvePlayCardInContext',
      'evaluate',
      'decideBeam',
      'decideOnePly',
      'presetIssues',
      'placementsForComposition',
      // Phase 1D.1a: budgeted generation / win detection / turn-end preview / analytics stay private
      'legalCardPlaysBudgeted',
      'budgetedChildren',
      'findImmediateWinningAction',
      'couldWinImmediately',
      'previewPlayerTurnEnd',
      'drawAtTurnEnd',
      'isWellFormedAgentContext',
      'SearchWork',
      'MatchAnalytics',
      'verifyFormation',
      'skipValidation',
      'trusted',
      'ignoreStateValidation',
      'forceAction',
    ]) {
      expect(api).not.toHaveProperty(name);
    }
  });
});

describe('engine purity (static scan of src/game)', () => {
  const sources = import.meta.glob('../../../src/game/**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  it('scans every engine module', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(15);
  });
  it.each([
    [/Math\.random\s*\(/, 'Math.random'],
    [/Date\.now\s*\(/, 'Date.now'],
    [/new Date\s*\(/, 'new Date'],
    [/randomUUID/, 'crypto.randomUUID'],
    [/from ['"](node:|fs|path|os|crypto|react|zustand|next|@supabase)/, 'platform import'],
    [/\b(window|document|localStorage|fetch|process)\./, 'platform global'],
  ])('no %s (%s)', (pattern) => {
    for (const [file, text] of Object.entries(sources)) {
      expect(pattern.test(text), file).toBe(false);
    }
  });
});
