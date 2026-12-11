'use client';
/**
 * Battle screen (Phase 3B §8–§22): board-first card play, basic unit actions, damage preview,
 * tactical conversion, discard, timer, AI turn, lone king and result.
 *
 * Rule knowledge lives ONLY in the runtime / engine: legal actions, getNextCardChoices and the
 * dry-run preview decide every highlight, chip and submission. This component keeps transient
 * selection in the Interaction Store (cleared by the binding on any view change) and submits
 * through the intent guard (stream + viewer + view version + client action id).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { CardChoice } from '../../../game/cards/legal-card-actions';
import type { MatchAction } from '../../../game/domain/action';
import type { CardInstance } from '../../../game/domain/card';
import type { Position } from '../../../game/domain/position';
import type { Seat, UnitType } from '../../../game/domain/unit';
import type { BattleView, RevealView, ViewUnit } from '../../../game/view/player-view';
import { getLoneKingCountdowns } from '../../../game/view/lone-king-countdown';
import type { LocalMatchController } from '../runtime/local-match-controller';
import { rulesetOf } from '../runtime/match-settings';
import type { ActionPreview, ViewerKey } from '../runtime/runtime-types';
import type { InteractionStore } from '../store/interaction-store';
import type { MatchViewStore } from '../store/match-view-store';
import type { PresentationStore } from '../store/presentation-store';
import { Board, type CellMark } from './board';
import { CardFace, Hand } from './hand';
import { posKey, samePos } from './model/board-coords';
import {
  actingUnit,
  actionFor,
  canConvert,
  finish,
  flowFrom,
  legalModes,
  pick,
  pickedUnits,
  stepOf,
  targetPreviews,
  type CardFlow,
  type CardFlowSource,
  type CardOutcome,
} from './model/card-flow';
import { describeEvent } from './model/event-text';
import type { IntentResult } from './model/intent';
import { CARDS, cardHint, REASON_TEXT, UNIT_GLYPH, UNIT_NAME } from './model/text';
import {
  actionableUnits,
  apBlocked,
  attackOn,
  moveTo,
  unitAt,
  unitOptions,
  unitStatus,
} from './model/unit-flow';
import { usePointerDrag } from './use-pointer-drag';

export interface BattleScreenProps {
  readonly runtime: LocalMatchController;
  readonly view: MatchViewStore;
  readonly interaction: InteractionStore;
  readonly presentation: PresentationStore;
  readonly submit: (action: MatchAction) => IntentResult;
  readonly seatName: (s: Seat) => string;
  readonly hotSeat: boolean;
  readonly remainingMs: number | null;
  readonly onRestart: () => void;
  readonly onHome: () => void;
}

const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function chipsOf(p: ActionPreview | undefined): CellMark['chips'] {
  if (p?.ok !== true || p.damage.length === 0) return undefined;
  const loss = p.damage.reduce((n, d) => n + d.hpLoss, 0);
  const killed = p.damage.some((d) => d.killed);
  const ctr = p.damage.reduce((n, d) => n + d.counterBonus, 0);
  const shd = p.damage.reduce((n, d) => n + d.absorbedDamage, 0);
  const out: { text: string; kind: 'dmg' | 'kill' | 'ctr' | 'shd' }[] = [];
  out.push(killed ? { text: '擊殺', kind: 'kill' } : { text: `−${loss}`, kind: 'dmg' });
  if (ctr > 0) out.push({ text: `剋+${ctr}`, kind: 'ctr' });
  if (shd > 0) out.push({ text: `盾${shd}`, kind: 'shd' });
  return out;
}

const winsFor = (p: ActionPreview | undefined, seat: Seat): boolean =>
  p?.ok === true && p.result?.kind === 'WIN' && p.result.winner === seat;

type ToastKind = string | null;

export function BattleScreen(props: BattleScreenProps) {
  const { runtime } = props;
  const s = useStore(props.view);
  const inter = useStore(props.interaction);
  const view = s.view as BattleView | RevealView | null;
  const viewer: ViewerKey = s.viewer;
  const seat: Seat | null = viewer === 'SPECTATOR' ? null : viewer;
  const [hover, setHover] = useState<Position | null>(null);
  const [toast, setToast] = useState<ToastKind>(null);
  const [confirmSurrender, setConfirmSurrender] = useState(false);
  const [detail, setDetail] = useState<CardInstance | null>(null);
  const [discardSel, setDiscardSel] = useState<ReadonlySet<string>>(new Set());
  const [log, setLog] = useState<readonly { seq: number; text: string; seat: Seat | null }[]>([]);
  const unitTypes = useRef(new Map<string, UnitType>());

  const battle =
    view !== null && (view.phase === 'BATTLE' || view.phase === 'FINISHED') ? view : null;
  const rules = s.settings === null ? null : rulesetOf(s.settings.rulesetId);
  const legal = useMemo<readonly MatchAction[]>(
    () => (seat === null || battle === null ? [] : runtime.getLegalActions(seat)),
    // the legal list changes exactly when the viewer's view version changes
    [runtime, seat, s.viewVersion, battle === null],
  );

  // remember unit types (removed units included) for the action log
  useEffect(() => {
    if (view === null) return;
    for (const u of view.units) unitTypes.current.set(u.id, u.type);
  }, [view]);

  // safe projected events → Presentation Store (Phase 3C animates them) → action log
  useEffect(() => {
    const stream = s.eventStream;
    const pres = props.presentation.getState();
    if (pres.stream !== stream) {
      setLog([]);
      return;
    }
    pres.enqueue(runtime.getEvents(viewer, pres.queuedThrough), null, stream);
    const lines: { seq: number; text: string; seat: Seat | null }[] = [];
    for (
      let e = props.presentation.getState().dequeue();
      e !== null;
      e = props.presentation.getState().dequeue()
    ) {
      const text = describeEvent(e.event, {
        viewer,
        unitTypes: unitTypes.current,
        seatName: props.seatName,
      });
      const evSeat = 'seat' in e.event ? e.event.seat : null;
      if (text !== null) lines.push({ seq: e.seq, text, seat: evSeat });
    }
    if (lines.length > 0) setLog((l) => [...l, ...lines].slice(-40));
  }, [s.eventStream, s.lastEventSeq, viewer, runtime, props.presentation, props.seatName]);

  // a new view version (turn change, timeout, reset, viewer switch) drops the discard selection
  useEffect(() => {
    setDiscardSel(new Set());
    setHover(null);
  }, [s.viewVersion, s.eventStream]);

  useEffect(() => {
    if (toast === null) return;
    const id = window.setTimeout(() => {
      setToast(null);
    }, 2200);
    return () => {
      window.clearTimeout(id);
    };
  }, [toast]);

  const myTurn =
    battle !== null &&
    seat !== null &&
    battle.result === null &&
    battle.turn.activeSeat === seat &&
    s.awaiting.kind === 'HUMAN' &&
    s.awaiting.seats.includes(seat);
  const phase = battle?.turn.phase ?? null;
  const hand = battle?.own?.hand ?? [];

  const doSubmit = useCallback(
    (action: MatchAction) => {
      props.interaction.getState().setPhase('SUBMITTING');
      const r = props.submit(action);
      props.interaction.getState().clear();
      if (r.status === 'ACCEPTED') return;
      const msg =
        r.status === 'DROPPED' || r.status === 'STALE'
          ? '畫面已更新，操作未送出'
          : r.status === 'TIMEOUT'
            ? '時間已到，操作未送出'
            : r.status === 'REJECTED'
              ? '這個操作目前不合法'
              : '現在不是你的操作時機';
      setToast(msg);
    },
    [props],
  );

  // ---------------------------------------------------------------- card flow (from the store)
  const card = hand.find((c) => c.id === inter.selectedCardId) ?? null;
  const src = useMemo<CardFlowSource | null>(
    () =>
      card === null || seat === null
        ? null
        : {
            next: (m, prefix) => runtime.getNextCardChoices(seat, card.id, m, prefix),
            preview: (a) => runtime.previewAction(seat, a),
          },
    [runtime, seat, card?.id, s.viewVersion],
  );
  const flow: CardFlow | null =
    card === null || src === null || !myTurn
      ? null
      : flowFrom(legal, card.id, card.definitionId, inter.pendingChoices, src);
  const step = flow !== null && src !== null ? stepOf(flow, src) : null;
  const modeOptions =
    inter.phase === 'CHOOSING_EFFECT' && flow !== null && src !== null
      ? finish(flow, src, legal)
      : null;

  const applyOutcome = (o: CardOutcome, from: CardFlow) => {
    const st = props.interaction.getState();
    if (o.kind === 'SUBMIT') {
      doSubmit(o.action);
    } else if (o.kind === 'CONTINUE') {
      for (const c of o.flow.prefix.slice(from.prefix.length)) st.pushChoice(c);
    } else if (o.kind === 'CHOOSE_MODE') {
      for (const c of o.flow.prefix.slice(from.prefix.length)) st.pushChoice(c);
      st.setPhase('CHOOSING_EFFECT');
    }
  };

  const pickChoice = (c: CardChoice) => {
    if (flow === null || src === null) return false;
    const o = pick(flow, c, src, legal);
    if (o.kind === 'INVALID') return false;
    applyOutcome(o, flow);
    return true;
  };

  const selectCard = (c: CardInstance) => {
    if (!myTurn || phase !== 'ACTION') return;
    const st = props.interaction.getState();
    if (st.selectedCardId === c.id) {
      st.clear();
      return;
    }
    if (legalModes(legal, c.id).length === 0) {
      setToast(canConvert(legal, c.id) ? '此卡目前只能戰術轉換' : '此卡目前沒有可用的效果');
      return;
    }
    st.selectCard(c.id, null, s.viewVersion);
  };

  // ---------------------------------------------------------------- unit selection
  const selectedUnit =
    inter.selectedUnitId === null || battle === null
      ? null
      : (battle.units.find((u) => u.id === inter.selectedUnitId) ?? null);
  const options = selectedUnit === null ? null : unitOptions(legal, selectedUnit.id);
  const actionable = useMemo(
    () => (myTurn && phase === 'ACTION' ? actionableUnits(legal) : new Set<string>()),
    [legal, myTurn, phase],
  );

  // ---------------------------------------------------------------- previews (engine dry-run)
  const unitPreviews = useMemo(() => {
    const m = new Map<string, ActionPreview>();
    if (options === null || seat === null || battle === null) return m;
    for (const a of options.attacks) m.set(a.targetId, runtime.previewAction(seat, a));
    const enemyBase = battle.bases[seat === 0 ? 1 : 0];
    for (const a of options.moves)
      if (samePos(a.destination, enemyBase))
        m.set(posKey(a.destination), runtime.previewAction(seat, a));
    return m;
  }, [runtime, seat, inter.selectedUnitId, s.viewVersion]);

  const cardTargetPreviews = useMemo(
    () =>
      flow !== null && src !== null
        ? targetPreviews(flow, src, legal)
        : new Map<string, ActionPreview>(),
    [src, inter.pendingChoices, inter.phase],
  );
  /** Cells that finish the card now and win the game (e.g. a charge onto the enemy base). */
  const cardCellWins = useMemo(() => {
    const out = new Set<string>();
    if (flow === null || src === null || step === null || seat === null) return out;
    for (const cell of step.cells) {
      let f: CardFlow = { ...flow, prefix: [...flow.prefix, { kind: 'CELL', position: cell }] };
      const alive = f.modes.filter((m) => {
        const n = src.next(m, f.prefix);
        return n.canFinish || n.choices.length > 0;
      });
      const nx = alive.flatMap((m) => src.next(m, f.prefix).choices);
      if (nx.length === 1 && nx[0]?.kind === 'TARGET' && nx[0].targetId === null)
        f = { ...f, prefix: [...f.prefix, { kind: 'TARGET', targetId: null }] };
      for (const m of alive) {
        const a = actionFor(legal, f, m);
        if (a !== null && winsFor(runtime.previewAction(seat, a), seat)) out.add(posKey(cell));
      }
    }
    return out;
  }, [src, inter.pendingChoices]);

  // ---------------------------------------------------------------- board clicks
  const onCell = (p: Position) => {
    if (battle === null || !myTurn || phase !== 'ACTION') return;
    if (dragApi.clickSwallowed()) return;
    const u = unitAt(battle, p);
    const st = props.interaction.getState();
    if (flow !== null && step !== null && inter.phase !== 'CHOOSING_EFFECT') {
      if (u !== null && step.units.includes(u.id) && pickChoice({ kind: 'UNIT', unitId: u.id }))
        return;
      if (step.cells.some((c) => samePos(c, p)) && pickChoice({ kind: 'CELL', position: p }))
        return;
      if (
        u !== null &&
        step.targets.includes(u.id) &&
        pickChoice({ kind: 'TARGET', targetId: u.id })
      )
        return;
      // anything else cancels the card (nothing was consumed)
      st.clear();
      if (u !== null && actionable.has(u.id) && flow.prefix.length === 0)
        st.selectUnit(u.id, s.viewVersion);
      return;
    }
    if (inter.phase === 'CHOOSING_EFFECT') {
      st.clear();
      return;
    }
    if (selectedUnit !== null && options !== null) {
      const atk = u === null ? null : attackOn(options, u.id);
      if (atk !== null) {
        doSubmit(atk);
        return;
      }
      const mv = moveTo(options, p);
      if (mv !== null) {
        doSubmit(mv);
        return;
      }
    }
    if (u !== null && actionable.has(u.id) && u.id !== selectedUnit?.id) {
      st.selectUnit(u.id, s.viewVersion);
      return;
    }
    st.clear();
  };

  // ---------------------------------------------------------------- desktop drag (card → unit)
  const dragApi = usePointerDrag<CardInstance>({
    onStart: (c) => {
      if (!myTurn || phase !== 'ACTION' || legalModes(legal, c.id).length === 0) return;
      props.interaction.getState().selectCard(c.id, null, s.viewVersion);
    },
    onDrop: (c, cell) => {
      const st = props.interaction.getState();
      if (st.selectedCardId !== c.id || battle === null || seat === null) return;
      const u = cell === null ? null : unitAt(battle, cell);
      const f = flowFrom(legal, c.id, c.definitionId, [], {
        next: (m, prefix) => runtime.getNextCardChoices(seat, c.id, m, prefix),
        preview: (a) => runtime.previewAction(seat, a),
      });
      if (u === null || f === null) {
        st.clear(); // illegal drop: nothing consumed, previous state restored
        return;
      }
      const o = pick(
        f,
        { kind: 'UNIT', unitId: u.id },
        {
          next: (m, prefix) => runtime.getNextCardChoices(seat, c.id, m, prefix),
          preview: (a) => runtime.previewAction(seat, a),
        },
        legal,
      );
      if (o.kind === 'INVALID') {
        st.clear();
        return;
      }
      applyOutcome(o, f);
    },
  });

  // Esc cancels; keyboard users can also back out step by step with Backspace
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = props.interaction.getState();
      if (e.key === 'Escape') st.clear();
      if (e.key === 'Backspace' && st.pendingChoices.length > 0) st.popChoice();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [props.interaction]);

  if (view === null || rules === null) return null;

  // ---------------------------------------------------------------- marks
  const marks = new Map<string, CellMark>();
  const setMark = (p: Position, m: CellMark) => {
    const k = posKey(p);
    marks.set(k, { ...marks.get(k), ...m });
  };
  let aim: { from: Position; to: Position[] } | null = null;
  if (battle !== null && flow !== null && step !== null) {
    pickedUnits(flow).forEach((id, i) => {
      const u = battle.units.find((x) => x.id === id);
      if (u !== undefined) setMark(u.position, { pickIndex: i + 1 });
    });
    if (inter.phase !== 'CHOOSING_EFFECT') {
      for (const id of step.units) {
        const u = battle.units.find((x) => x.id === id);
        if (u !== undefined) setMark(u.position, { unitPick: true });
      }
      for (const c of step.cells) setMark(c, { move: true, win: cardCellWins.has(posKey(c)) });
      for (const t of step.targets) {
        if (t === null) continue;
        const u = battle.units.find((x) => x.id === t);
        if (u === undefined) continue;
        const pv = cardTargetPreviews.get(t);
        setMark(u.position, {
          attack: true,
          chips: chipsOf(pv),
          win: seat !== null && winsFor(pv, seat),
        });
      }
      const actor = actingUnit(flow);
      const au = actor === null ? undefined : battle.units.find((x) => x.id === actor);
      if (au !== undefined && (step.targets.length > 0 || step.cells.length > 0)) {
        const targets = step.targets.flatMap((t) => {
          const u = t === null ? undefined : battle.units.find((x) => x.id === t);
          return u === undefined ? [] : [u.position];
        });
        const all = [...targets, ...step.cells];
        const hot =
          hover !== null && all.some((p) => samePos(p, hover))
            ? [hover]
            : all.length <= 4
              ? all
              : [];
        aim = { from: au.position, to: hot };
      }
    }
  } else if (battle !== null && selectedUnit !== null && options !== null) {
    for (const a of options.moves)
      setMark(a.destination, {
        move: true,
        win: seat !== null && winsFor(unitPreviews.get(posKey(a.destination)), seat),
      });
    for (const a of options.attacks) {
      const u = battle.units.find((x) => x.id === a.targetId);
      const pv = unitPreviews.get(a.targetId);
      if (u !== undefined)
        setMark(u.position, {
          attack: true,
          chips: chipsOf(pv),
          win: seat !== null && winsFor(pv, seat),
        });
    }
    if (
      hover !== null &&
      options.attacks.some((a) =>
        samePos(battle.units.find((u) => u.id === a.targetId)?.position ?? { x: -1, y: -1 }, hover),
      )
    )
      aim = { from: selectedUnit.position, to: [hover] };
  }

  // status tags (moved / attacked / AP insufficient) — from the view and the legal list
  const unitTags = new Map<string, { text: string; kind?: 'ap' }[]>();
  if (battle !== null) {
    for (const u of battle.units) {
      if (u.owner !== battle.turn.activeSeat) continue;
      const st = unitStatus(battle, u);
      const tags: { text: string; kind?: 'ap' }[] = [];
      if (st.moved) tags.push({ text: '已動' });
      if (st.attacked) tags.push({ text: '已攻' });
      if (myTurn && apBlocked(battle, u, legal)) tags.push({ text: 'AP不足', kind: 'ap' });
      if (tags.length > 0) unitTags.set(u.id, tags);
    }
  }

  // ---------------------------------------------------------------- hint (one line)
  const discardNeed = (() => {
    const d = legal.find((a) => a.type === 'SELECT_DISCARDS');
    return d?.type === 'SELECT_DISCARDS' ? d.cardInstanceIds.length : 0;
  })();
  let hint: string;
  if (view.phase === 'REVEAL') hint = '亮陣：雙方佈陣公開';
  else if (battle?.result != null) hint = '對局結束';
  else if (s.awaiting.kind === 'AI') hint = 'AI 思考中…';
  else if (!myTurn) hint = `${props.seatName(battle?.turn.activeSeat ?? 0)}的回合`;
  else if (phase === 'DISCARD') hint = `手牌超過上限：選擇 ${discardNeed} 張棄掉`;
  else if (modeOptions?.kind === 'CHOOSE_MODE') hint = '兩種效果都可用：選擇要使用的效果';
  else if (flow !== null && card !== null)
    hint = `${CARDS[card.definitionId].name}：${cardHint(card.definitionId, flow.modes, flow.prefix.length)}`;
  else if (selectedUnit !== null) hint = `${UNIT_NAME[selectedUnit.type]}：點選移動位置或攻擊目標`;
  else if (battle.turn.actionPoints === 0) hint = 'AP 已用完：可戰術轉換或結束回合';
  else hint = '選擇己方棋子，或選一張牌';

  const playable = new Set(hand.filter((c) => legalModes(legal, c.id).length > 0).map((c) => c.id));
  const convertible = new Set(hand.filter((c) => canConvert(legal, c.id)).map((c) => c.id));
  const canEnd = legal.some((a) => a.type === 'END_TURN');
  const canSurrender = legal.some((a) => a.type === 'SURRENDER');
  const enemySeat: Seat = seat === 1 ? 0 : 1;
  const ownSeat: Seat = seat ?? 0;
  const countdowns = battle === null ? [] : getLoneKingCountdowns(battle, rules);
  const unlimited = s.settings?.turnTime.kind === 'UNLIMITED';
  const lowTime = props.remainingMs !== null && props.remainingMs < 10_000;

  // hovered target breakdown (desktop panel)
  const hoverUnit = battle !== null && hover !== null ? unitAt(battle, hover) : null;
  const hoverPreview =
    hoverUnit === null
      ? undefined
      : (cardTargetPreviews.get(hoverUnit.id) ?? unitPreviews.get(hoverUnit.id));

  const armyRows = (owner: Seat) =>
    (battle ?? view).units
      .filter((u) => u.owner === owner)
      .map((u) => (
        <div className="army-row" key={u.id}>
          <span className={`mini ${owner === ownSeat ? '' : 'enemy'}`}>{UNIT_GLYPH[u.type]}</span>
          <span style={{ width: 34 }}>{UNIT_NAME[u.type]}</span>
          <span className="hpbar">
            <i style={{ width: `${(100 * u.hp) / u.maxHp}%` }} />
          </span>
          <span className="small">
            {u.hp}/{u.maxHp}
            {u.shield > 0 ? ` 盾${u.shield}` : ''}
          </span>
        </div>
      ));

  const loneKingInfo = countdowns.map((c) => (
    <div key={c.seat} className="kv">
      <span className={`badge ${c.seat === ownSeat ? 'badge-own' : 'badge-enemy'}`}>
        {c.seat === ownSeat ? '我方孤王' : '敵方孤王'}
      </span>
      <span className="small">
        {c.status === 'COUNTING'
          ? c.turnLimitFirst
            ? `回合上限先到（尚有 ${c.ownTurnsBeforeTurnLimit ?? 0} 個己方回合）`
            : c.isFinalOwnTurn
              ? '最後反擊回合'
              : `剩 ${c.remainingOwnTurns ?? 0} 個己方回合`
          : c.status === 'TIMED_OUT'
            ? '倒數結束'
            : '—'}
      </span>
    </div>
  ));
  const bothLone = countdowns.filter((c) => c.status === 'COUNTING').length === 2;
  const exemptNote =
    battle?.loneKing !== undefined && battle.loneKing.exempt.some((e) => e) ? (
      <p className="small muted" style={{ margin: '4px 0 0' }}>
        開局僅主帥的一方不計孤王倒數
      </p>
    ) : null;

  const timerText = unlimited
    ? '∞ 不限時'
    : props.remainingMs === null
      ? '—'
      : fmt(props.remainingMs);

  const actionsBar = (
    <>
      {modeOptions?.kind === 'CHOOSE_MODE' && card !== null ? (
        <div className="mode-menu" role="group" aria-label="選擇效果">
          {modeOptions.options.map((o) => {
            const t = CARDS[card.definitionId];
            const pv = runtime.previewAction(ownSeat, o.action);
            return (
              <button
                key={o.mode}
                type="button"
                data-mode={o.mode}
                onClick={() => {
                  doSubmit(o.action);
                }}
              >
                <b>
                  {o.mode === 'EXCLUSIVE'
                    ? `專屬：${t.exclusiveShort}`
                    : (t.second?.label ?? '通用')}
                </b>
                <span>
                  {pv.ok ? `${pv.apCost} AP` : ''}
                  {pv.ok && pv.shields.length > 0 ? `・護盾 ${pv.shields[0]?.shield ?? 0}` : ''}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div
        className="m-bar"
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}
      >
        {flow !== null && flow.prefix.length > 0 ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              props.interaction.getState().popChoice();
            }}
          >
            上一步
          </button>
        ) : null}
        {flow !== null || selectedUnit !== null ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              props.interaction.getState().clear();
            }}
            data-act="cancel"
          >
            取消
          </button>
        ) : null}
        {flow !== null &&
        step?.canFinish === true &&
        inter.phase !== 'CHOOSING_EFFECT' &&
        step.units.length + step.cells.length + step.targets.length > 0 ? (
          <button
            type="button"
            className="btn btn-sm btn-gold"
            data-act="finish-card"
            onClick={() => {
              if (src === null) return;
              const o = finish(flow, src, legal);
              applyOutcome(o, flow);
            }}
          >
            完成出牌
          </button>
        ) : null}
        {card !== null ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost m-only"
            onClick={() => {
              setDetail(card);
            }}
          >
            卡牌說明
          </button>
        ) : null}
        {phase === 'DISCARD' && myTurn ? (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-act="discard"
            disabled={discardSel.size !== discardNeed}
            onClick={() => {
              doSubmit({ type: 'SELECT_DISCARDS', seat, cardInstanceIds: [...discardSel] });
            }}
          >
            確認棄牌（{discardSel.size}/{discardNeed}）
          </button>
        ) : null}
      </div>
    </>
  );

  return (
    <div className="match">
      <header className="topbar">
        <span className="title">紙上談兵</span>
        <span
          className={`badge ${myTurn ? 'badge-own' : 'badge-enemy'}`}
          data-turn={myTurn ? 'own' : 'other'}
        >
          {battle === null
            ? '亮陣'
            : `第 ${battle.turn.turnNumber} 回合・${props.seatName(battle.turn.activeSeat)}`}
        </span>
        {battle !== null ? (
          <span className="ap-pips m-only" aria-label={`AP ${battle.turn.actionPoints}`}>
            {Array.from(
              { length: Math.max(rules.turn.actionPoints, battle.turn.actionPoints) },
              (_, i) => (
                <i key={i} className={i < battle.turn.actionPoints ? 'on' : ''} />
              ),
            )}
          </span>
        ) : null}
        <span
          className={`timer m-only ${lowTime ? 'low' : ''}`}
          style={{ fontSize: 16 }}
          data-timer
        >
          {timerText}
        </span>
        {s.awaiting.kind === 'AI' ? (
          <span className="ai-banner" data-ai="thinking">
            AI 思考中
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
          </span>
        ) : null}
        <span className="spacer" />
        {myTurn && canEnd ? (
          <button
            type="button"
            className="btn btn-sm btn-primary m-only"
            data-act="end-turn"
            onClick={() => {
              doSubmit({ type: 'END_TURN', seat });
            }}
          >
            結束回合
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={!canSurrender}
          onClick={() => {
            setConfirmSurrender(true);
          }}
        >
          投降
        </button>
      </header>

      <aside className="side-l">
        <section className="panel">
          <h3 style={{ margin: 0, fontSize: 14 }}>
            {props.hotSeat ? `我方（${props.seatName(ownSeat)}）` : '我方'}
          </h3>
          <div className="army-list">{armyRows(ownSeat)}</div>
        </section>
        <section className="panel">
          <h3 style={{ margin: 0, fontSize: 14 }}>敵方（{props.seatName(enemySeat)}）</h3>
          <div className="army-list">{armyRows(enemySeat)}</div>
          {battle !== null ? (
            <p className="small muted" style={{ margin: '6px 0 0' }}>
              手牌 {battle.seats[enemySeat].handCount}・牌庫 {battle.seats[enemySeat].deckCount}
            </p>
          ) : null}
        </section>
        {countdowns.length > 0 ? (
          <section className="panel" data-lone-king>
            <h3 style={{ margin: 0, fontSize: 14 }}>孤王倒數{bothLone ? '（雙方）' : ''}</h3>
            {loneKingInfo}
          </section>
        ) : (
          exemptNote
        )}
      </aside>

      <main className="board-area">
        <div className="status-line" role="status" aria-live="polite" data-hint>
          {hint}
        </div>
        <Board
          viewer={viewer}
          units={view.units}
          bases={view.bases}
          marks={marks}
          selectedUnitId={selectedUnit?.id ?? null}
          canAct={flow === null && selectedUnit === null ? actionable : undefined}
          unitTags={unitTags}
          aim={aim}
          hot={dragApi.drag?.hot ?? null}
          onCell={onCell}
          onHover={setHover}
          overlay={view.phase === 'REVEAL' ? <div className="reveal-banner">亮 陣</div> : null}
        />
        {countdowns.length > 0 ? (
          <div className="m-only small" style={{ textAlign: 'center' }}>
            {loneKingInfo}
          </div>
        ) : null}
      </main>

      <aside className="side-r">
        <section className="panel turn-card">
          <h2 className={myTurn ? 'who-own' : 'who-enemy'}>
            {battle === null
              ? '亮陣'
              : myTurn
                ? '你的回合'
                : `${props.seatName(battle.turn.activeSeat)}的回合`}
          </h2>
          {battle !== null ? (
            <>
              <div className="kv">
                <span>回合</span>
                <b>第 {battle.turn.turnNumber} 回合</b>
              </div>
              <div className="kv">
                <span>階段</span>
                <b>{battle.turn.phase === 'DISCARD' ? '棄牌' : '行動'}</b>
              </div>
              <div className="kv">
                <span>AP</span>
                <span
                  className="ap-pips"
                  aria-label={`AP ${battle.turn.actionPoints}`}
                  data-ap={battle.turn.actionPoints}
                >
                  {Array.from(
                    { length: Math.max(rules.turn.actionPoints, battle.turn.actionPoints) },
                    (_, i) => (
                      <i key={i} className={i < battle.turn.actionPoints ? 'on' : ''} />
                    ),
                  )}
                </span>
              </div>
              <div className="kv">
                <span>{s.timer?.kind === 'REVEAL' ? '亮陣' : '回合時間'}</span>
                <span className={`timer ${lowTime ? 'low' : ''}`} data-timer>
                  {timerText}
                </span>
              </div>
              <div className="kv">
                <span>戰術轉換</span>
                <b>{battle.turn.tacticalConversionUsed ? '本回合已用' : '可用'}</b>
              </div>
            </>
          ) : null}
          {myTurn && canEnd ? (
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: 10 }}
              data-act="end-turn"
              onClick={() => {
                doSubmit({ type: 'END_TURN', seat });
              }}
            >
              結束回合
            </button>
          ) : null}
        </section>
        {hoverPreview?.ok === true && hoverPreview.damage.length > 0 ? (
          <section className="panel preview-box" data-preview>
            <b>傷害預覽</b>
            {hoverPreview.damage.map((d, i) => (
              <dl key={i}>
                <dt>基礎傷害</dt>
                <dd>{d.baseDamage}</dd>
                <dt>兵種相剋</dt>
                <dd>+{d.counterBonus}</dd>
                <dt>卡牌加成</dt>
                <dd>+{d.cardBonus}</dd>
                <dt>護盾吸收</dt>
                <dd>−{d.absorbedDamage}</dd>
                <dt>實際損失</dt>
                <dd>{d.hpLoss} HP</dd>
                <dt>結果</dt>
                <dd>{d.killed ? '擊殺' : `剩 ${d.remainingHp} HP`}</dd>
              </dl>
            ))}
          </section>
        ) : null}
        <section className="panel">
          <b className="small">戰況</b>
          <ol className="log" data-log>
            {log.slice(-12).map((l) => (
              <li
                key={l.seq}
                style={{
                  color: l.seat !== null && l.seat !== ownSeat ? 'var(--enemy-ink)' : undefined,
                }}
              >
                {l.text}
              </li>
            ))}
          </ol>
        </section>
      </aside>

      <footer className="hand-area">
        {seat !== null && battle !== null ? (
          <Hand
            cards={hand}
            selectedId={card?.id ?? null}
            playable={myTurn && phase === 'ACTION' ? playable : new Set()}
            convertible={myTurn && phase === 'ACTION' ? convertible : new Set()}
            draggingId={dragApi.drag?.item.id ?? null}
            discard={
              phase === 'DISCARD' && myTurn ? { chosen: discardSel, need: discardNeed } : null
            }
            disabled={!myTurn || phase !== 'ACTION'}
            onCard={(c) => {
              if (dragApi.clickSwallowed()) return;
              if (phase === 'DISCARD' && myTurn) {
                setDiscardSel((cur) => {
                  const n = new Set(cur);
                  if (n.has(c.id)) n.delete(c.id);
                  else if (n.size < discardNeed) n.add(c.id);
                  return n;
                });
                return;
              }
              selectCard(c);
            }}
            onConvert={(c) => {
              doSubmit({ type: 'TACTICAL_CONVERSION', seat, cardInstanceId: c.id });
            }}
            onCardPointerDown={(c, ev) => {
              dragApi.begin(c, ev);
            }}
          />
        ) : null}
        <div className="hand-side">{actionsBar}</div>
      </footer>

      {dragApi.drag !== null ? (
        <div className="drag-ghost" style={{ left: dragApi.drag.x, top: dragApi.drag.y }}>
          <CardFace card={dragApi.drag.item} />
        </div>
      ) : null}

      {toast !== null ? (
        <div className="toast" role="alert">
          {toast}
        </div>
      ) : null}

      {detail !== null ? (
        <div
          className="overlay"
          role="dialog"
          aria-modal
          onClick={() => {
            setDetail(null);
          }}
        >
          <div className="dialog">
            <h2>{CARDS[detail.definitionId].name}</h2>
            <p>
              {CARDS[detail.definitionId].ap} AP・{CARDS[detail.definitionId].exclusive}
            </p>
            {CARDS[detail.definitionId].second !== null ? (
              <p className="muted">
                {CARDS[detail.definitionId].second?.label}：
                {CARDS[detail.definitionId].second?.text}
              </p>
            ) : null}
            <p className="small muted">{CARDS[detail.definitionId].condition}</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDetail(null);
                }}
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmSurrender ? (
        <div className="overlay" role="dialog" aria-modal>
          <div className="dialog">
            <h2>確定投降？</h2>
            <p className="muted">投降後對局立即結束，判定為敗北。</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setConfirmSurrender(false);
                }}
              >
                繼續作戰
              </button>
              <button
                type="button"
                className="btn btn-danger"
                data-act="confirm-surrender"
                onClick={() => {
                  setConfirmSurrender(false);
                  if (seat !== null) doSubmit({ type: 'SURRENDER', seat });
                }}
              >
                投降
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {battle?.result != null ? (
        <ResultDialog
          battle={battle}
          viewerSeat={seat}
          hotSeat={props.hotSeat}
          seatName={props.seatName}
          onRestart={props.onRestart}
          onHome={props.onHome}
        />
      ) : null}
    </div>
  );
}

function ResultDialog(p: {
  readonly battle: BattleView;
  readonly viewerSeat: Seat | null;
  readonly hotSeat: boolean;
  readonly seatName: (s: Seat) => string;
  readonly onRestart: () => void;
  readonly onHome: () => void;
}) {
  const r = p.battle.result;
  if (r === null) return null;
  const reason = REASON_TEXT[r.reason];
  let title = '和局';
  let cls = '';
  if (r.kind === 'WIN') {
    if (p.hotSeat || p.viewerSeat === null) {
      title = `${p.seatName(r.winner)}勝`;
      cls = 'win';
    } else if (r.winner === p.viewerSeat) {
      title = '勝利';
      cls = 'win';
    } else {
      title = '敗北';
      cls = 'lose';
    }
  }
  const survivors = (seat: Seat) => {
    const us = p.battle.units.filter((u: ViewUnit) => u.owner === seat);
    const n = (t: UnitType) => us.filter((u) => u.type === t).length;
    return (
      (['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const)
        .filter((t) => n(t) > 0)
        .map((t) => `${UNIT_GLYPH[t]}×${n(t)}`)
        .join('　') || '—'
    );
  };
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal
      data-result={r.kind === 'DRAW' ? 'DRAW' : cls}
    >
      <div className="dialog" style={{ textAlign: 'center' }}>
        <div className={`result-title ${cls}`}>{title}</div>
        <p style={{ margin: '6px 0 0', fontWeight: 700 }}>{reason.title}</p>
        <p className="muted small" style={{ marginTop: 2 }}>
          {reason.detail}
        </p>
        <div className="panel" style={{ textAlign: 'left', marginTop: 12 }}>
          <div className="kv">
            <span>總回合數</span>
            <b>{p.battle.turn.turnNumber}</b>
          </div>
          {([0, 1] as const).map((seat) => (
            <div className="kv" key={seat}>
              <span>{p.seatName(seat)}存活</span>
              <b>{survivors(seat)}</b>
            </div>
          ))}
        </div>
        <div className="actions" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn" onClick={p.onHome}>
            回首頁
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-act="play-again"
            onClick={p.onRestart}
          >
            再來一局
          </button>
        </div>
      </div>
    </div>
  );
}
