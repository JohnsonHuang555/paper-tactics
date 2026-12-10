/**
 * Cavalry basic-move regression list (Gameplay UX Refinement V2 §8), run against the
 * REAL engine with the prototype's v1.4-playtest ruleset.  `npm run design:check`
 * Exits non-zero on any failure. Infantry / archer / king movement must be unchanged.
 */
import {
  V1_3,
  chooseAgentAction,
  createAgentContext,
  createAgentRandomState,
  getStrategyConfig,
  projectPlayerState,
  recordStep,
  replayGame,
  startReplay,
  type MatchAction,
  type MatchState,
  type Ruleset,
} from '../../../src/game';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import { LocalHost } from '../src/authority';
import { V1_4_PLAYTEST } from '../src/rulesets';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed += 1;
};
const u = (id: string, owner: 0 | 1, type: UnitSpec['type'], x: number, y: number): UnitSpec => ({
  id,
  owner,
  type,
  x,
  y,
});
const host = (units: UnitSpec[], rules: Ruleset = V1_4_PLAYTEST) =>
  LocalHost.fromBattle(
    createBattleState({
      rules,
      units: [u('K0', 0, 'KING', 6, 0), u('K1', 1, 'KING', 6, 6), ...units],
      bases: [
        { x: 6, y: 0 },
        { x: 6, y: 6 },
      ],
      activeSeat: 0,
      turnNumber: 4,
      hands: [['ASSAULT'], ['ASSAULT']],
    }),
    rules,
  );
const moves = (h: LocalHost, id: string) =>
  h
    .legal(0)
    .filter(
      (a): a is Extract<MatchAction, { type: 'BASIC_MOVE' }> =>
        a.type === 'BASIC_MOVE' && a.unitId === id,
    )
    .map((a) => `${a.destination.x},${a.destination.y}`)
    .sort();
const has = (list: string[], ...cells: string[]) => cells.every((c) => list.includes(c));
const lacks = (list: string[], ...cells: string[]) => cells.every((c) => !list.includes(c));

// open board: cavalry at (2,2)
{
  const m = moves(host([u('C0', 0, 'CAVALRY', 2, 2)]), 'C0');
  check('1. 合法移動 1 格', has(m, '2,3', '2,1', '1,2', '3,2'), m.join(' '));
  check('2. 合法移動 2 格', has(m, '2,4', '2,0', '0,2', '4,2'));
  check('3. 不可基礎移動 3 格', lacks(m, '2,5', '5,2'));
  check('4. 不可斜向', lacks(m, '3,3', '1,1', '3,1', '1,3'));
  check('5. 不可轉彎（L 形）', lacks(m, '3,4', '1,4', '4,3', '4,1'));
  check('   基礎移動恰好 8 格', m.length === 8, String(m.length));
}
{
  const m = moves(host([u('C0', 0, 'CAVALRY', 2, 2), u('I0', 0, 'INFANTRY', 2, 3)]), 'C0');
  check('6. 第一格被阻擋（己方棋子）→ 該方向 0 格', lacks(m, '2,3', '2,4'), m.join(' '));
}
{
  const m = moves(host([u('C0', 0, 'CAVALRY', 2, 2), u('A1', 1, 'ARCHER', 2, 4)]), 'C0');
  check('7. 第二格被阻擋（敵方棋子）→ 只能 1 格', has(m, '2,3') && lacks(m, '2,4'), m.join(' '));
}
{
  // enemy infantry at (3,3): its ZoC includes (2,3) = first cell north of the cavalry
  const m = moves(host([u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 3, 3)]), 'C0');
  check(
    '8. 第一格進入 ZoC → 停在第一格，不能到第二格',
    has(m, '2,3') && lacks(m, '2,4'),
    m.join(' '),
  );
}
{
  // enemy infantry at (3,4): ZoC includes (2,4) = second cell
  const m = moves(host([u('C0', 0, 'CAVALRY', 2, 2), u('I1', 1, 'INFANTRY', 3, 4)]), 'C0');
  check('9. 第二格進入 ZoC → 可停在第二格', has(m, '2,3', '2,4'), m.join(' '));
}
{
  const h = host([u('C0', 0, 'CAVALRY', 2, 2), u('A1', 1, 'ARCHER', 2, 5)]);
  const r = h.apply({ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 2, y: 4 } });
  const atk = h
    .legal(0)
    .some((a) => a.type === 'BASIC_ATTACK' && a.unitId === 'C0' && a.targetId === 'A1');
  check('10. 移動 2 格後可合法攻擊', r.ok && atk);
  const ev = h.log(0).find((e) => e.event.type === 'UNIT_MOVED');
  check(
    '    UNIT_MOVED 事件帶 2 格路徑（動畫依此播放）',
    ev !== undefined && ev.event.type === 'UNIT_MOVED' && ev.event.path.length === 2,
  );
}
{
  // enemy base (6,6) empty: king elsewhere
  const g = LocalHost.fromBattle(
    createBattleState({
      rules: V1_4_PLAYTEST,
      units: [u('K0', 0, 'KING', 0, 0), u('K1', 1, 'KING', 0, 6), u('C0', 0, 'CAVALRY', 6, 4)],
      bases: [
        { x: 0, y: 0 },
        { x: 6, y: 6 },
      ],
      activeSeat: 0,
      turnNumber: 4,
      hands: [['ASSAULT'], ['ASSAULT']],
    }),
    V1_4_PLAYTEST,
  );
  g.apply({ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 6, y: 6 } });
  const v = g.view(0);
  check(
    '11. 基礎移動 2 格直接攻陷敵方本陣',
    v.phase === 'FINISHED' && v.result?.reason === 'BASE_CAPTURED',
  );
}
{
  const h = host([
    u('C0', 0, 'CAVALRY', 2, 2),
    u('I0', 0, 'INFANTRY', 4, 1),
    u('A0', 0, 'ARCHER', 0, 0),
  ]);
  check(
    '    步兵移動不變（十字 1）',
    moves(h, 'I0').join(' ') === ['3,1', '4,0', '4,2', '5,1'].sort().join(' '),
    moves(h, 'I0').join(' '),
  );
  check('    弓兵移動不變（斜向 1）', moves(h, 'A0').join(' ') === '1,1', moves(h, 'A0').join(' '));
  check(
    '    主帥移動不變（八方向 1；角落 3 格）',
    moves(h, 'K0').join(' ') === ['5,0', '5,1', '6,1'].join(' '),
    moves(h, 'K0').join(' '),
  );
  const h13 = host([u('C0', 0, 'CAVALRY', 2, 2)], V1_3);
  check(
    '    v1.3 未被修改（騎兵基礎仍 1 格、4 個終點）',
    moves(h13, 'C0').length === 4 && V1_3.units.CAVALRY.movement.basic.maxDistance === 1,
  );
}
{
  const h = host([u('C0', 0, 'CAVALRY', 2, 2)]);
  const ctx = createAgentContext((h as unknown as { state: MatchState }).state, V1_4_PLAYTEST, 0);
  const two =
    ctx.ok &&
    ctx.context.legalActions.some(
      (a) => a.type === 'BASIC_MOVE' && a.unitId === 'C0' && a.destination.y === 4,
    );
  check('12. AI 合法行動查詢含 2 格移動', two);
  const pv = projectPlayerState((h as unknown as { state: MatchState }).state, V1_4_PLAYTEST, 1);
  check(
    '13. PlayerView 正常投影（rulesetVersion = v1.4-playtest）',
    pv.phase === 'BATTLE' && pv.rulesetVersion === 'v1.4-playtest',
  );
}
// 14. replay compatibility: a full AI-vs-AI match recorded under v1.4-playtest
function recordGame(rules: Ruleset, seed: number) {
  const s = startReplay(rules, { matchId: `rp-${seed}`, seed });
  if (!s.ok) throw new Error(s.error.message);
  let session = s.session;
  const rng = [createAgentRandomState(seed, 0), createAgentRandomState(seed + 1, 1)];
  let cav2 = 0;
  for (let i = 0; i < 2000; i += 1) {
    const st = session.state;
    if (st.kind === 'FINISHED') break;
    if (st.kind === 'REVEAL') {
      const r = recordStep(rules, session, 'SYSTEM', {
        type: 'REVEAL_COMPLETE',
        matchId: st.matchId,
        phase: 'REVEAL',
      });
      if (!r.ok) throw new Error(r.error.message);
      session = r.session;
      continue;
    }
    const seat =
      st.kind === 'DEPLOYMENT' ? (st.deployments[0].locked ? 1 : 0) : st.battle.turn.activeSeat;
    const c = createAgentContext(st, rules, seat);
    if (!c.ok) throw new Error(c.error.message);
    const d = chooseAgentAction({
      context: c.context,
      rules,
      randomState: rng[seat]!,
      config: getStrategyConfig('BALANCED'),
    });
    rng[seat] = d.nextRandomState;
    if (!d.ok) throw new Error(d.reason);
    if (st.kind === 'BATTLE' && d.action.type === 'BASIC_MOVE') {
      const unit = st.battle.units.find((x) => x.id === (d.action as { unitId: string }).unitId);
      const a = d.action;
      if (
        unit?.type === 'CAVALRY' &&
        Math.abs(unit.position.x - a.destination.x) +
          Math.abs(unit.position.y - a.destination.y) ===
          2
      )
        cav2 += 1;
    }
    const r = recordStep(rules, session, 'ACTION', d.action);
    if (!r.ok) throw new Error(r.error.message);
    session = r.session;
  }
  return { record: session.record, final: session.state, cav2 };
}
{
  const g = recordGame(V1_4_PLAYTEST, 4401);
  const same = replayGame(JSON.parse(JSON.stringify(g.record)), V1_4_PLAYTEST);
  const wrong = replayGame(JSON.parse(JSON.stringify(g.record)), V1_3);
  const old = recordGame(V1_3, 4402);
  const wrong2 = replayGame(JSON.parse(JSON.stringify(old.record)), V1_4_PLAYTEST);
  const fin = g.final.kind === 'FINISHED' ? g.final.battle.result?.reason : g.final.kind;
  check(
    '14. v1.4-playtest replay 可在 v1.4-playtest 重現',
    same.ok,
    `終局 ${fin}，AI 騎兵基礎移動 2 格 ${g.cav2} 次`,
  );
  check('    v1.4-playtest replay 不會被 v1.3 重播（拒絕）', !wrong.ok);
  check('    v1.3 replay 不會被 v1.4-playtest 重播（拒絕）', !wrong2.ok);
}
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
