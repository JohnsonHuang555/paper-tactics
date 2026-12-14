'use client';
import { useMemo, useState, useRef, useLayoutEffect } from 'react';
import type { Seat } from '../../../../game/domain/unit';
import {
  CARD_CATALOG_V2 as cards,
  type CardChoiceV2,
  type GameActionV2,
  type PlayerViewV2,
} from '../../../../game/v2';
import type { V2Snapshot } from '../../runtime/v2-match';
import { Board, type CellMark } from '../board';
import { posKey, toScreen } from '../model/board-coords';
import { REASON_TEXT } from '../model/text';
import { planCard, positionOf, eventNotes } from '../model/v2-play';
import { effects, category } from './cards';

type Props = {
  s: V2Snapshot;
  v: PlayerViewV2;
  name: (seat: Seat) => string;
  send: (action: GameActionV2) => void;
  again: () => void;
  setup: () => void;
  seconds: number | null;
};
export function Battle({ s, v, name, send, again, setup, seconds }: Props) {
  const [folded, fold] = useState(false);
  const [selected, select] = useState('');
  const [partial, setPartial] = useState<CardChoiceV2[]>([]);
  const [history, showHistory] = useState(false);
  const seat = s.viewer;
  const actor = v.turn.activeSeat;
  const mine = v.players[seat];
  const other = v.players[seat === 0 ? 1 : 0];
  const playing = s.stage === 'BATTLE' && !s.ai;
  const expectedStateVersion = v.stateVersion;
  const card = v.hand.find((c) => c.id === selected);
  const plan = useMemo(() => (card ? planCard(v, card, partial) : null), [v, card, partial]);
  const preview = plan?.preview;
  const current = v.players[actor];
  const choice = v.pendingChoice;
  const result = v.result;
  const marks = new Map<string, CellMark>();
  for (const [key, c] of plan?.cells ?? [])
    marks.set(
      key,
      c.kind === 'TARGET'
        ? { attack: true }
        : c.kind === 'CELL'
          ? { move: true }
          : { unitPick: true },
    );
  for (const p of plan?.area ?? []) marks.set(posKey(p), { attack: true });
  partial.forEach((c, i) => {
    const p = positionOf(v, c);
    if (p) marks.set(posKey(p), { ...marks.get(posKey(p)), pickIndex: i + 1 });
  });
  if (preview?.ok && preview.kind === 'DETERMINISTIC') {
    for (const e of preview.events) {
      if (
        e.type !== 'UNIT_ATTACKED' &&
        e.type !== 'FIXED_DAMAGE' &&
        e.type !== 'UNIT_HEALED' &&
        e.type !== 'SHIELD_GAINED'
      )
        continue;
      const id = 'targetId' in e ? e.targetId : e.unitId;
      const u = v.units.find((x) => x.id === id);
      if (!u) continue;
      const key = posKey(u.position);
      const text =
        e.type === 'UNIT_HEALED'
          ? '+' + String(e.amount)
          : e.type === 'SHIELD_GAINED'
            ? '盾' + String(e.shield)
            : e.killed
              ? '擊破'
              : e.hpLoss
                ? '−' + String(e.hpLoss)
                : '格擋';
      marks.set(key, { ...marks.get(key), chips: [{ text, kind: 'hpLoss' in e ? 'dmg' : 'shd' }] });
    }
  }
  const tags = new Map<string, { text: string }[]>();
  for (const x of v.statuses)
    if (x.kind !== 'FOG')
      tags.set(x.unitId, [
        ...(tags.get(x.unitId) ?? []),
        { text: x.kind === 'VALOR' ? '勇' : '凍' },
      ]);
  const notes = eventNotes(s.events.filter((e) => e.type !== 'CARDS_DRAWN' || e.seat === seat));
  const map = useRef<HTMLDivElement>(null);
  // Effects are disposable. The committed board stays interactive even if the browser
  // drops a frame, suspends a tab or never dispatches animationend.
  useLayoutEffect(() => {
    const root = map.current;
    if (
      !root ||
      document.hidden ||
      root.closest('.reduce') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof root.animate !== 'function'
    )
      return;
    const animations: Animation[] = [];
    const duration = root.closest('.quick') ? 145 : 310;
    const pieces = Array.from(root.querySelectorAll<HTMLElement>('[data-unit]'));
    const piece = (id: string) =>
      pieces.find((el) => el.dataset['unit'] === id)?.querySelector('.piece');
    const offset = (id: string, p: { x: number; y: number }, scale: number) => {
      const dest = root
        .querySelector(`[data-x="${p.x}"][data-y="${p.y}"]`)
        ?.getBoundingClientRect();
      const origin = pieces.find((el) => el.dataset['unit'] === id)?.getBoundingClientRect();
      return dest && origin
        ? `${(dest.x - origin.x) * scale}px ${(dest.y - origin.y) * scale}px`
        : '0px 0px';
    };
    let delay = 0;
    for (const e of s.events) {
      if (e.type === 'UNIT_MOVED' || e.type === 'UNITS_SWAPPED') {
        for (const id of e.type === 'UNIT_MOVED' ? [e.unitId] : e.unitIds) {
          const el = piece(id);
          const from = s.before.find((u) => u.id === id)?.position;
          if (el && from)
            animations.push(
              el.animate([{ translate: offset(id, from, 1) }, { translate: '0px 0px' }], {
                duration,
                easing: 'ease-out',
                delay,
                fill: 'backwards',
              }),
            );
        }
        delay = duration;
      } else if (e.type === 'UNIT_ATTACKED') {
        const el = piece(e.attackerId);
        const target = s.before.find((u) => u.id === e.targetId);
        if (el && target)
          animations.push(
            el.animate(
              [
                { translate: '0px 0px' },
                { translate: offset(e.attackerId, target.position, 0.18) },
                { translate: '0px 0px' },
              ],
              { duration, delay },
            ),
          );
        delay = duration;
      }
    }
    const cancel = () => {
      for (const a of animations) a.cancel();
    };
    document.addEventListener('visibilitychange', cancel);
    return () => {
      document.removeEventListener('visibilitychange', cancel);
      cancel();
    };
  }, [s.events, s.before]);
  const details = preview?.ok
    ? preview.kind === 'HIDDEN'
      ? preview.looked !== undefined
        ? '查看 ' + String(preview.looked) + ' 張'
        : '預計抽取 ' + String(preview.drawCount) + ' 張'
      : eventNotes(preview.events).slice(1).join(' · ')
    : '';
  const next = plan?.next.nextOptions[0]?.choice.kind;
  const instruction =
    next === 'UNIT'
      ? '選擇亮起的棋子'
      : next === 'CELL'
        ? card?.definitionId === 'HEAVENLY_FIRE'
          ? '選擇天火中心'
          : '選擇目的地'
        : next === 'TARGET'
          ? '選擇目標'
          : next === 'HAND_CARD'
            ? '選擇要棄掉的手牌'
            : next === 'LINE'
              ? '選擇行或列'
              : '';
  const info = card ? cards[card.definitionId] : null;
  const unavailable =
    info && info.ap > mine.currentAP
      ? 'AP 不足'
      : plan && !plan.next.partialValid
        ? '目前沒有合法目標'
        : '';
  const prompt =
    unavailable ||
    [
      instruction,
      plan?.next.canFinish ? (instruction ? '也可直接出牌' : '確認後出牌') : '',
      details,
    ]
      .filter(Boolean)
      .join(' · ');
  const reset = (id = '', keepOpen = false) => {
    fold(id !== '' && !keepOpen);
    select(id);
    setPartial([]);
  };
  const surrender = () => {
    if (window.confirm('確定要投降嗎？')) send({ type: 'SURRENDER', seat, expectedStateVersion });
  };
  return (
    <div
      data-folded={folded}
      data-selected={!!card}
      className={s.stage === 'BATTLE' ? 'tableau' : 'vgrid'}
    >
      <div className="vmap" ref={map}>
        <div className="vstrip">
          <b>{name(seat === 0 ? 1 : 0)}</b>
          <span>
            手牌 {other.handCount} 牌庫 {other.deckCount}
          </span>
          <button
            onClick={() => {
              showHistory(!history);
            }}
          >
            查看牌堆
          </button>
        </div>
        <Board
          viewer={seat}
          units={v.units}
          bases={v.bases}
          marks={marks}
          unitTags={tags}
          onCell={(p) => {
            const c = plan?.cells.get(posKey(p));
            if (c) setPartial([...partial, c]);
          }}
          overlay={
            <div className="vfx" aria-hidden>
              {s.events.map((e, i) => {
                const hit = e.type === 'FIXED_DAMAGE' || e.type === 'UNIT_ATTACKED';
                const id = hit ? e.targetId : 'unitId' in e ? e.unitId : null;
                const pos =
                  e.type === 'UNIT_MOVED'
                    ? e.to
                    : (v.units.find((u) => u.id === id)?.position ??
                      s.before.find((u) => u.id === id)?.position);
                if (!pos) return null;
                const cell = toScreen(pos, seat, { width: 7, height: 7 });
                const label = hit
                  ? e.killed
                    ? '擊破'
                    : e.hpLoss
                      ? '−' + String(e.hpLoss)
                      : '格擋'
                  : e.type === 'UNIT_MOVED'
                    ? '移'
                    : e.type === 'UNIT_HEALED'
                      ? '+' + String(e.amount)
                      : e.type === 'SHIELD_GAINED'
                        ? '盾'
                        : e.type === 'FROST_APPLIED'
                          ? '凍'
                          : e.type === 'VALOR_GAINED'
                            ? '勇'
                            : '';
                return label ? (
                  <b
                    key={i}
                    style={{
                      left: String(((cell.col + 0.5) * 100) / 7) + '%',
                      top: String(((cell.row + 0.5) * 100) / 7) + '%',
                    }}
                  >
                    {label}
                  </b>
                ) : null;
              })}
            </div>
          }
        />
        <div className="vstrip">
          <b>{name(seat)}</b>
          <span>
            手牌 {mine.handCount} 牌庫 {mine.deckCount}
          </span>
          <button
            onClick={() => {
              showHistory(!history);
            }}
          >
            查看牌堆
          </button>
        </div>
      </div>
      <section className="panel vpanel">
        {result ? (
          <>
            <small>第 {v.turn.turnNumber} 回合 · 戰報</small>
            <h2>{result.kind === 'DRAW' ? '和局' : name(result.winner) + '獲勝'}</h2>
            <p>
              {REASON_TEXT[result.reason].title} · {REASON_TEXT[result.reason].detail}
            </p>
            <button className="btn btn-own" onClick={again}>
              再戰一局
            </button>
            <button className="btn" onClick={setup}>
              重選陣營
            </button>
          </>
        ) : s.stage === 'REVEAL' ? (
          <>
            <small>雙方已鎖定</small>
            <h2>{name(actor)}先手</h2>
            <p>擊倒對方主帥，或移動到敵方本陣即可獲勝。</p>
          </>
        ) : (
          <>
            <div className="vap">
              <b>
                {name(actor)} AP {current.currentAP} / {current.maxAP}
              </b>
              <span>
                {Array.from({ length: Math.max(10, current.currentAP) }, (_, i) => (
                  <i
                    key={i}
                    className={
                      i >= current.maxAP && i < current.currentAP
                        ? 'bonus'
                        : i < current.currentAP
                          ? 'lit'
                          : i < current.maxAP
                            ? 'empty'
                            : ''
                    }
                  />
                ))}
              </span>
              {current.currentAP > current.maxAP && (
                <em>臨時 +{current.currentAP - current.maxAP}</em>
              )}
            </div>
            <button
              className="hand-switch"
              aria-controls="hand"
              aria-expanded={!folded}
              onClick={() => {
                fold(!folded);
              }}
            >
              {folded ? '展開' : '收合'}手牌 · {v.hand.length} {folded ? '▴' : '▾'}
            </button>
            <div className="vnotes" aria-live="polite">
              {v.statuses.map((x) =>
                x.kind === 'FOG' ? <p key={x.seat}>{name(x.seat)}迷霧 · 弓兵射程 2</p> : null,
              )}
              {v.loneKing.deadline.map((n, i) =>
                n === null ? null : (
                  <p className="urgent" key={i}>
                    {name(i === 0 ? 0 : 1)}孤王 · 第 {n} 回合結束判負
                  </p>
                ),
              )}
              {(mine.consecutiveAfkTimeouts >= 2 || v.noProgressTurnCount >= 17) && (
                <strong className="urgent">
                  閒置 {mine.consecutiveAfkTimeouts}/3 · 無損 {v.noProgressTurnCount}/20 ·{' '}
                </strong>
              )}
              {card && !folded ? prompt : notes.join(' ') || '選擇手牌開始行動'}
            </div>
            <div id="hand" className="vhand">
              {v.hand.map((c, index) => {
                const meta = cards[c.definitionId];
                const discard = partial.some(
                  (x) => x.kind === 'HAND_CARD' && x.cardInstanceId === c.id,
                );
                const eligible = plan?.hands.has(c.id);
                const active = selected === c.id;
                return (
                  <button
                    key={c.id}
                    data-card={c.definitionId}
                    style={
                      {
                        '--angle': String((index - (v.hand.length - 1) / 2) * 2) + 'deg',
                        '--drop':
                          String(Math.pow(index - (v.hand.length - 1) / 2, 2) * 1.25) + 'px',
                      } as React.CSSProperties
                    }
                    title={effects[c.definitionId]}
                    aria-label={
                      meta.name +
                      '，' +
                      category[meta.category] +
                      '，' +
                      String(meta.ap) +
                      ' AP' +
                      (discard ? '，棄置' : '')
                    }
                    className={`vtile ${meta.ap > mine.currentAP && !eligible ? 'costly' : ''} ${meta.category} ${eligible ? 'eligible' : ''}`}
                    disabled={!playing || !!choice}
                    aria-pressed={active || discard}
                    onClick={() => {
                      if (discard) {
                        setPartial(
                          partial.filter(
                            (x) => x.kind !== 'HAND_CARD' || x.cardInstanceId !== c.id,
                          ),
                        );
                        return;
                      }
                      if (eligible) {
                        setPartial([...partial, { kind: 'HAND_CARD', cardInstanceId: c.id }]);
                        return;
                      }
                      reset(active ? '' : c.id, c.definitionId === 'REGROUP');
                    }}
                  >
                    <span>
                      <b>{meta.ap}</b>
                      {discard && <em>棄置</em>}
                    </span>
                    <i aria-hidden="true" className="illustration" />
                    <strong data-long={meta.name.length >= 4}>{meta.name}</strong>
                  </button>
                );
              })}
            </div>
            <div className="vdetail">
              {card && info ? (
                <>
                  <div className={`focus-card ${info.category}`} data-card-art={card.definitionId}>
                    <i className="illustration" aria-hidden="true" />
                  </div>
                  <div className="focus-copy">
                    <b>
                      {info.name} · {category[info.category]} · {info.ap} AP
                    </b>
                    <p className="instruction">{prompt}</p>
                    <div className="effect">{effects[card.definitionId]}</div>
                    {plan?.lines.map((l) => (
                      <button
                        className="btn btn-sm"
                        key={l.axis + String(l.index)}
                        onClick={() => {
                          setPartial([...partial, l]);
                        }}
                      >
                        {l.axis === 'ROW'
                          ? '第 ' + String(l.index + 1) + ' 行'
                          : String.fromCharCode(65 + l.index) + ' 列'}
                      </button>
                    ))}
                  </div>
                </>
              ) : s.ai ? (
                '電腦正在決定下一步…'
              ) : mine.currentAP === 0 ? (
                '行動點已用完，可以結束回合。'
              ) : (
                '先選手牌，再依提示選擇棋子或格子。'
              )}
            </div>
            {playing && !choice && (
              <div className="vrow">
                {card ? (
                  <>
                    <button
                      className="btn"
                      onClick={() => {
                        reset();
                      }}
                    >
                      取消
                    </button>
                    {partial.length > 0 && (
                      <button
                        className="btn"
                        onClick={() => {
                          setPartial(partial.slice(0, -1));
                        }}
                      >
                        上一步
                      </button>
                    )}
                    <button
                      className="btn btn-own"
                      data-cast
                      disabled={!plan?.action || !preview?.ok}
                      onClick={() => {
                        if (plan?.action) send(plan.action);
                      }}
                    >
                      {plan?.next.terminalVictory ? '出牌獲勝' : '確認出牌'}
                    </button>
                  </>
                ) : (
                  <>
                    <button className="btn btn-ghost" onClick={surrender}>
                      投降
                    </button>
                    <button
                      className="btn btn-own"
                      data-end
                      onClick={() => {
                        send({ type: 'END_TURN', seat, expectedStateVersion });
                      }}
                    >
                      結束回合
                    </button>
                  </>
                )}
              </div>
            )}
            {choice && (
              <div className="vcurtain">
                <section
                  className="panel vpanel"
                  role="dialog"
                  aria-modal="true"
                  aria-label="偵察選牌"
                >
                  <h2>偵察 · 選一張</h2>
                  <p>
                    其餘依原順序放回牌庫底部。
                    {seconds !== null ? '剩餘 ' + String(seconds) + ' 秒。' : ''}
                  </p>
                  {choice.options.map((c) => {
                    const ok = choice.selectable.includes(c.id);
                    return (
                      <button
                        data-card-art={c.definitionId}
                        className={`vpick ${cards[c.definitionId].category}`}
                        key={c.id}
                        disabled={!ok}
                        onClick={() => {
                          send({
                            type: 'CHOOSE_CARD',
                            seat,
                            expectedStateVersion,
                            choiceId: choice.choiceId,
                            cardInstanceId: c.id,
                          });
                        }}
                      >
                        <i className="illustration" aria-hidden="true" />
                        <b>
                          {cards[c.definitionId].name} · {cards[c.definitionId].ap} AP{' '}
                          {ok ? '' : '（缺少兵種）'}
                        </b>
                        <br />
                        {effects[c.definitionId]}
                      </button>
                    );
                  })}
                  <button className="btn btn-ghost" onClick={surrender}>
                    投降
                  </button>
                </section>
              </div>
            )}
          </>
        )}
        {history && (
          <div className="vcurtain">
            <section className="panel vpanel" role="dialog" aria-label="牌堆">
              <h2>牌堆</h2>
              <p>{notes.join(' · ')}</p>
              <p className="small muted">
                無生命損失 {v.noProgressTurnCount} / 20 連續閒置 {mine.consecutiveAfkTimeouts} / 3
              </p>
              {v.players.map((p, i) => (
                <p key={i}>
                  {name(i === 0 ? 0 : 1)} · 手牌 {p.handCount} · 牌庫 {p.deckCount} · 棄牌{' '}
                  {p.discards.length} · {p.discards.map((id) => cards[id].name).join('、') || '無'}
                </p>
              ))}
              <button
                className="btn btn-sm"
                onClick={() => {
                  showHistory(false);
                }}
              >
                收起
              </button>
            </section>
          </div>
        )}
      </section>
    </div>
  );
}
