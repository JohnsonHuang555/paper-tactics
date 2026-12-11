'use client';
/**
 * Secret deployment (Phase 3B §7). Only the viewer's OWN DeploymentView is shown; nothing
 * about the opponent's army exists in it (the public "locked" flag only). Legal cells, types,
 * presets, auto-complete and lock all come from the legal action list. Desktop: click or drag
 * (palette / placed unit → cell). Mobile: tap. No Undo (not a rule).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { MatchAction } from '../../../game/domain/action';
import type { Position } from '../../../game/domain/position';
import type { Seat, UnitType } from '../../../game/domain/unit';
import type { DeploymentView } from '../../../game/view/player-view';
import type { LocalMatchController } from '../runtime/local-match-controller';
import { rulesetOf } from '../runtime/match-settings';
import type { MatchViewStore } from '../store/match-view-store';
import { Board, type CellMark } from './board';
import { posKey } from './model/board-coords';
import {
  canPlaceType,
  DEPLOY_ORDER,
  deployActionAt,
  has,
  moveCells,
  placeCells,
  presets,
} from './model/deployment-model';
import {
  beginOperation,
  type IntentResult,
  type OperationOrigin,
  type ViewIdentity,
} from './model/intent';
import { PRESET_DESC, PRESET_NAME, UNIT_GLYPH, UNIT_NAME } from './model/text';
import { unitAt } from './model/unit-flow';
import { usePointerDrag } from './use-pointer-drag';

type Held =
  | { readonly kind: 'TYPE'; readonly unitType: UnitType }
  | { readonly kind: 'UNIT'; readonly unitId: string };
/** A held item remembers the operation it belongs to (Phase 3B.1 F01). */
interface Holding {
  readonly held: Held;
  readonly origin: OperationOrigin;
}

export interface DeploymentScreenProps {
  readonly runtime: LocalMatchController;
  readonly view: MatchViewStore;
  readonly submit: (origin: OperationOrigin, action: MatchAction) => IntentResult;
  readonly nextId: () => string;
  readonly seatName: (s: Seat) => string;
  readonly remainingMs: number | null;
  readonly onHome: () => void;
}

const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function DeploymentScreen(p: DeploymentScreenProps) {
  const s = useStore(p.view);
  const view = s.view as DeploymentView | null;
  const seat: Seat | null = s.viewer === 'SPECTATOR' ? null : s.viewer;
  const [holding, setHolding] = useState<Holding | null>(null);
  const held = holding?.held ?? null;
  const [msg, setMsg] = useState<string | null>(null);
  const legal: readonly MatchAction[] = seat === null ? [] : p.runtime.getLegalActions(seat);
  const identity: ViewIdentity = useMemo(
    () => ({ eventStream: s.eventStream, viewer: s.viewer, viewVersion: s.viewVersion }),
    [s.eventStream, s.viewer, s.viewVersion],
  );
  const begin = useCallback(() => beginOperation(identity, p.nextId), [identity, p.nextId]);
  const hold = (h: Held | null) => {
    setHolding(h === null ? null : { held: h, origin: begin() });
  };

  // any change of the view (edit accepted, timeout, viewer switch) drops the held item
  useEffect(() => {
    setHolding(null);
  }, [s.viewVersion, s.eventStream]);

  const send = (origin: OperationOrigin, a: MatchAction | null) => {
    if (a === null) {
      setMsg('這裡不能放置');
      return;
    }
    const r = p.submit(origin, a);
    setHolding(null);
    setMsg(r.status === 'ACCEPTED' ? null : '操作未送出（畫面已更新）');
  };

  const drag = usePointerDrag<Held>(identity, p.nextId, {
    onStart: (h, origin) => {
      setHolding({ held: h, origin });
    },
    onDrop: (h, cell, origin) => {
      const a = cell === null ? null : deployActionAt(legal, h, cell);
      if (a === null) setHolding(null);
      else send(origin, a);
    },
    onCancel: () => {
      setHolding(null);
    },
  });

  if (view === null || s.settings === null) return null;
  const rules = rulesetOf(s.settings.rulesetId);
  const own = view.own;
  const locked = own?.locked === true;
  const enemySeat: Seat = seat === 1 ? 0 : 1;

  const marks = new Map<string, CellMark>();
  const targets =
    held === null
      ? []
      : held.kind === 'TYPE'
        ? placeCells(legal, held.unitType)
        : moveCells(legal, held.unitId);
  for (const c of targets) marks.set(posKey(c), { place: true });
  const zone: Position[] = [];
  if (seat !== null)
    for (const y of rules.deployment.rows[seat])
      for (let x = 0; x < rules.board.width; x += 1) zone.push({ x, y });

  const onCell = (c: Position) => {
    if (locked || seat === null || drag.clickSwallowed()) return;
    const u = own === null ? null : unitAt(own, c);
    if (holding !== null) {
      const a = deployActionAt(legal, holding.held, c);
      if (a !== null) {
        send(holding.origin, a);
        return;
      }
      if (u !== null && holding.held.kind === 'UNIT' && holding.held.unitId === u.id) {
        hold(null);
        return;
      }
    }
    if (u !== null) {
      hold({ kind: 'UNIT', unitId: u.id });
      return;
    }
    hold(null);
  };

  const heldUnit =
    held?.kind === 'UNIT' ? (own?.units.find((u) => u.id === held.unitId) ?? null) : null;
  const usedPct = own === null ? 0 : (100 * own.usedBudget) / own.budget;
  const act = (type: MatchAction['type']) => legal.find((a) => a.type === type) ?? null;

  return (
    <div className="match deploy">
      <header className="topbar">
        <span className="title">紙上談兵・佈陣</span>
        <span className="badge badge-own">{seat === null ? '' : p.seatName(seat)}</span>
        <span
          className={`timer ${p.remainingMs !== null && p.remainingMs < 10_000 ? 'low' : ''}`}
          style={{ fontSize: 18 }}
          data-timer
        >
          {p.remainingMs === null ? '—' : fmt(p.remainingMs)}
        </span>
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-ghost" onClick={p.onHome}>
          離開
        </button>
      </header>

      <aside className="side-l">
        <section className="panel">
          <h3 style={{ margin: 0, fontSize: 14 }}>兵種（點選或拖曳到藍色區域）</h3>
          <div className="palette" style={{ marginTop: 8 }}>
            {DEPLOY_ORDER.map((t) => {
              const def = rules.units[t];
              const n = own?.counts[t] ?? 0;
              const ok = !locked && canPlaceType(legal, t);
              return (
                <button
                  key={t}
                  type="button"
                  className="pal"
                  data-pal={t}
                  aria-pressed={held?.kind === 'TYPE' && held.unitType === t}
                  disabled={!ok}
                  onClick={() => {
                    if (drag.clickSwallowed()) return;
                    hold(
                      held?.kind === 'TYPE' && held.unitType === t
                        ? null
                        : { kind: 'TYPE', unitType: t },
                    );
                  }}
                  onPointerDown={(ev) => {
                    if (ok) drag.begin({ kind: 'TYPE', unitType: t }, ev);
                  }}
                >
                  <span className={`mini ${t === 'KING' ? '' : ''}`}>{UNIT_GLYPH[t]}</span>
                  <span style={{ flex: 1 }}>
                    <b>{UNIT_NAME[t]}</b>
                    <span className="meta">
                      {' '}
                      {def.cost} 點・HP {def.hp}
                    </span>
                    <br />
                    <span className="meta">
                      已放 {n}/{def.maxCount}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </aside>

      <main className="board-area">
        <div className="status-line" role="status" data-hint>
          {locked
            ? view.locked[enemySeat]
              ? '雙方已確認，即將亮陣'
              : '已確認佈陣，等待對手…'
            : held === null
              ? '選擇兵種或已放置的棋子'
              : held.kind === 'TYPE'
                ? `放置${UNIT_NAME[held.unitType]}：點選虛線格`
                : `移動${heldUnit === null ? '' : UNIT_NAME[heldUnit.type]}：點選虛線格，或移除`}
          {msg !== null ? <span className="warn"> {msg}</span> : null}
        </div>
        <Board
          viewer={s.viewer}
          units={own?.units ?? []}
          zone={zone}
          marks={marks}
          selectedUnitId={heldUnit?.id ?? null}
          hot={drag.drag?.hot ?? null}
          onCell={onCell}
          onUnitPointerDown={(u, ev) => {
            if (!locked) drag.begin({ kind: 'UNIT', unitId: u.id }, ev);
          }}
        />
        <p className="small muted" style={{ margin: 0 }}>
          敵方佈陣：保密（{view.locked[enemySeat] ? '已確認' : '佈陣中'}）
        </p>
      </main>

      <aside className="side-r">
        <section className="panel">
          <div className="kv">
            <span>預算</span>
            <b data-budget>
              {own?.usedBudget ?? 0}/{own?.budget ?? rules.army.budget}（剩{' '}
              {own?.remainingBudget ?? rules.army.budget}）
            </b>
          </div>
          <div className="budget">
            <i style={{ width: `${usedPct}%` }} />
          </div>
          <div className="kv">
            <span>棋子</span>
            <b>
              {own?.unitCount ?? 0}/{rules.army.maxUnits}
            </b>
          </div>
          <div className="kv">
            <span>主帥</span>
            <b>{(own?.counts.KING ?? 0) === 1 ? '已放置' : '尚未放置（必須 1 枚）'}</b>
          </div>
        </section>
        <section className="panel">
          <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>快速陣型</h3>
          <div className="seg">
            {presets(legal).map((id) => (
              <button
                key={id}
                type="button"
                title={PRESET_DESC[id]}
                data-preset={id}
                disabled={locked}
                onClick={() => {
                  send(
                    begin(),
                    legal.find((a) => a.type === 'APPLY_FORMATION_PRESET' && a.presetId === id) ??
                      null,
                  );
                }}
              >
                {PRESET_NAME[id] ?? id}
              </button>
            ))}
          </div>
        </section>
        <section className="panel" style={{ display: 'grid', gap: 8 }}>
          {heldUnit !== null ? (
            <button
              type="button"
              className="btn btn-danger"
              data-act="remove"
              onClick={() => {
                if (holding === null) return;
                send(
                  holding.origin,
                  legal.find(
                    (a) => a.type === 'REMOVE_DEPLOYED_UNIT' && a.unitId === heldUnit.id,
                  ) ?? null,
                );
              }}
            >
              移除{UNIT_NAME[heldUnit.type]}
            </button>
          ) : null}
          <button
            type="button"
            className="btn"
            data-act="auto"
            disabled={locked || !has(legal, 'AUTO_COMPLETE_DEPLOYMENT')}
            onClick={() => {
              send(begin(), act('AUTO_COMPLETE_DEPLOYMENT'));
            }}
          >
            自動補齊
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            data-act="clear"
            disabled={locked || (own?.unitCount ?? 0) === 0}
            onClick={() => {
              send(begin(), act('CLEAR_DEPLOYMENT'));
            }}
          >
            清除
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-act="lock"
            disabled={locked || !has(legal, 'LOCK_DEPLOYMENT')}
            onClick={() => {
              send(begin(), act('LOCK_DEPLOYMENT'));
            }}
          >
            {locked ? '已確認' : '確認佈陣'}
          </button>
          <p className="small muted" style={{ margin: 0 }}>
            時間到時，引擎會自動補齊並確認。
          </p>
        </section>
      </aside>

      {drag.drag !== null ? (
        <div className="drag-ghost" style={{ left: drag.drag.x, top: drag.drag.y }}>
          <span className="mini" style={{ width: 40, height: 40, fontSize: 22 }}>
            {drag.drag.item.kind === 'TYPE'
              ? UNIT_GLYPH[drag.drag.item.unitType]
              : (() => {
                  const id = drag.drag.item.unitId;
                  const u = own?.units.find((x) => x.id === id);
                  return u === undefined ? '' : UNIT_GLYPH[u.type];
                })()}
          </span>
        </div>
      ) : null}
    </div>
  );
}
