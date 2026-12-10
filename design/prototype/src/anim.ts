/**
 * Phase 2 Addendum — event-driven animation (ANIMATION_SPEC.md).
 *
 *   Game Engine → Projected Events → Animation Queue → Presentation State
 *
 * - Input: the PlayerEvents the viewer is allowed to see (projectEventsForPlayer) and the
 *   PREVIOUS public unit list. Nothing here decides rules, damage, AP or results: every
 *   number shown comes from an event field.
 * - Presentation state (PUnit map) is a throw-away copy drawn on an fx layer over the board
 *   while the formal PlayerView is already rendered underneath; at the end (or on skip)
 *   the fx layer is removed and the formal view shows.
 * - Opponent draws arrive as CARDS_DRAWN_COUNT → card backs only. Deployment / reveal use
 *   only data the viewer already has.
 */
import type { CardId, GameResult, PlayerEvent, Seat, UnitType } from '../../../src/game';
import { CARDS } from './text';

export type AnimMode = 'normal' | 'fast' | 'simple';

/** Design timings at 1× (ms). ANIMATION_SPEC §3 — fast = ×0.5, simple = essential only. */
export const TIMING = {
  select: 100,
  hint: 160,
  moveBase: 150,
  movePerCell: 60,
  moveMax: 350,
  gallop: 260,
  melee: 320,
  meleeImpact: 140,
  arrow: 420,
  arrowFlight: 300,
  charge: 460,
  chargeImpact: 240,
  card: 420,
  /** V2.1 card cast: lift in hand → fly to the acting piece → ink stamp (blocking ≈ 350ms). */
  cardLift: 80,
  cardFly: 200,
  cardStamp: 140,
  damage: 480,
  death: 420,
  shield: 320,
  draw: 300,
  discard: 300,
  conversion: 500,
  ap: 200,
  turn: 300,
  lock: 420,
  reveal: 700,
  revealStagger: 45,
  loneKing: 520,
  finalWarn: 460,
  finale: 1200,
} as const;

export interface PUnit {
  id: string;
  owner: Seat;
  type: UnitType;
  hp: number;
  maxHp: number;
  shield: number;
  x: number;
  y: number;
}

export type Extra =
  { kind: 'LONE_KING_TRIGGER'; seat: Seat } | { kind: 'LONE_KING_FINAL'; seat: Seat };

export interface StageOptions {
  /** The board element (cells with data-x / data-y). */
  board: HTMLElement;
  /** Where HUD targets (data-hud="deck-0" …) are looked up. */
  hudRoot: HTMLElement;
  viewer: Seat;
  units: Map<string, PUnit>;
  piece: (u: PUnit) => string;
  mode: () => AnimMode;
  signal: AbortSignal;
  /** Text for side names in banners. */
  sideName: (s: Seat) => string;
  /** Screen rect of the hand slot the viewer's card was played from (captured before the engine call). */
  castFrom?: DOMRect | null;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res) => {
    if (signal.aborted || ms <= 0) return res();
    const t = window.setTimeout(res, ms);
    signal.addEventListener('abort', () => {
      window.clearTimeout(t);
      res();
    });
  });

const ATTACK_KIND: Record<UnitType, 'seal' | 'slash' | 'arrow' | 'charge'> = {
  KING: 'seal',
  INFANTRY: 'slash',
  ARCHER: 'arrow',
  CAVALRY: 'charge',
};

export class Stage {
  private readonly o: StageOptions;
  private readonly layer: HTMLElement;
  private readonly global: HTMLElement;
  private readonly els = new Map<string, HTMLElement>();
  private card: { id: CardId; mode: string } | null = null;
  private cast: HTMLElement | null = null;
  /** Events after the one being played (look-ahead for the card's landing cell). */
  private rest: readonly PlayerEvent[] = [];
  private finished = false;

  constructor(o: StageOptions) {
    this.o = o;
    o.board.classList.add('hold');
    this.layer = document.createElement('div');
    this.layer.className = 'fx-layer';
    o.board.appendChild(this.layer);
    this.global = document.createElement('div');
    this.global.className = 'fx-global';
    document.body.appendChild(this.global);
    for (const u of o.units.values()) this.spawn(u);
  }

  // -------------------------------------------------------------- geometry & helpers
  private get k(): number {
    const m = this.o.mode();
    return m === 'fast' ? 0.5 : m === 'simple' ? 0.6 : 1;
  }
  private get simple(): boolean {
    return this.o.mode() === 'simple';
  }
  private t(ms: number): number {
    return Math.round(ms * this.k);
  }
  private wait(ms: number) {
    return sleep(this.t(ms), this.o.signal);
  }
  private cell(x: number, y: number) {
    const c = this.o.board.querySelector<HTMLElement>(`.cell[data-x="${x}"][data-y="${y}"]`);
    if (c === null) return { cx: 0, cy: 0, s: 40 };
    return {
      cx: c.offsetLeft + c.offsetWidth / 2,
      cy: c.offsetTop + c.offsetHeight / 2,
      s: c.offsetWidth,
    };
  }
  private place(el: HTMLElement, x: number, y: number) {
    const { cx, cy, s } = this.cell(x, y);
    el.style.left = `${cx - s / 2}px`;
    el.style.top = `${cy - s / 2}px`;
    el.style.width = `${s}px`;
    el.style.height = `${s}px`;
  }
  private spawn(u: PUnit) {
    const el = document.createElement('div');
    el.className = 'fx-piece';
    el.innerHTML = this.o.piece(u);
    this.place(el, u.x, u.y);
    this.layer.appendChild(el);
    this.els.set(u.id, el);
  }
  private refresh(u: PUnit) {
    const el = this.els.get(u.id);
    if (el) el.innerHTML = this.o.piece(u);
  }
  private fx(cls: string, x: number, y: number, html = '', scale = 1): HTMLElement {
    const el = document.createElement('div');
    el.className = `fx ${cls}`;
    el.innerHTML = html;
    const { cx, cy, s } = this.cell(x, y);
    const size = s * scale;
    el.style.left = `${cx - size / 2}px`;
    el.style.top = `${cy - size / 2}px`;
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    this.layer.appendChild(el);
    return el;
  }
  private anim(
    el: Element,
    frames: Keyframe[],
    ms: number,
    easing = 'cubic-bezier(.2,.7,.2,1)',
    remove = false,
  ) {
    const a = el.animate(frames, { duration: Math.max(1, this.t(ms)), easing, fill: 'forwards' });
    if (remove) a.finished.then(() => el.remove()).catch(() => el.remove());
    return a;
  }
  private hud(name: string): DOMRect | null {
    const el = this.o.hudRoot.querySelector<HTMLElement>(`[data-hud="${name}"]`);
    return el ? el.getBoundingClientRect() : null;
  }
  private side(seat: Seat) {
    return seat === this.o.viewer ? 'own' : 'enemy';
  }

  // -------------------------------------------------------------- public
  async play(events: readonly PlayerEvent[], extras: readonly Extra[] = []): Promise<void> {
    for (let i = 0; i < events.length; i += 1) {
      if (this.o.signal.aborted || this.finished) break;
      this.rest = events.slice(i + 1);
      await this.step(events[i] as PlayerEvent);
    }
    this.endCast();
    for (const x of extras) {
      if (this.o.signal.aborted || this.finished) break;
      if (x.kind === 'LONE_KING_TRIGGER') await this.loneKing(x.seat, false);
      else await this.loneKing(x.seat, true);
    }
    if (!this.o.signal.aborted) await this.wait(60);
  }

  dispose() {
    this.layer.remove();
    this.global.remove();
    this.o.board.classList.remove('hold');
  }

  // -------------------------------------------------------------- event steps
  private async step(e: PlayerEvent): Promise<void> {
    switch (e.type) {
      case 'CARD_PLAYED':
        return this.castCard(e.definitionId, e.mode, e.seat);
      case 'AP_SPENT':
        this.apPulse(e.amount);
        return;
      case 'UNIT_MOVED':
        return this.move(e.unitId, e.path.length > 0 ? e.path : [e.to], e.stoppedByZoneOfControl);
      case 'UNIT_ATTACKED':
        return this.attackWindup(e.attackerId, e.targetId);
      case 'DAMAGE_RESOLVED':
        return this.impact(e);
      case 'UNIT_REMOVED':
        return this.death(e.unitId);
      case 'SHIELD_GRANTED':
        return this.shieldUp(e.unitId, e.shield);
      case 'SHIELD_EXPIRED': {
        const u = this.o.units.get(e.unitId);
        if (u) {
          u.shield = 0;
          this.refresh(u);
        }
        return;
      }
      case 'CARDS_DRAWN':
        return this.fly(
          `deck-${e.seat}`,
          `hand-${e.seat}`,
          e.cards.map((c) => c.definitionId),
          TIMING.draw,
          true,
        );
      case 'CARDS_DRAWN_COUNT':
        return this.fly(
          `deck-${e.seat}`,
          `hand-${e.seat}`,
          Array.from({ length: e.count }, () => null),
          TIMING.draw,
          true,
        );
      case 'TACTICAL_CONVERTED':
        return this.convert(e.seat, e.sourceDefinitionId);
      case 'CARDS_DISCARDED':
        return this.fly(`hand-${e.seat}`, `pile-${e.seat}`, e.definitionIds, TIMING.discard, false);
      case 'TURN_STARTED':
        this.endCast();
        return this.turnBanner(e.seat, e.turnNumber);
      case 'GAME_FINISHED':
        this.endCast();
        this.finished = true;
        return this.finale(e.result);
      default:
        return;
    }
  }

  /** Board cell where the card's effect lands (target / shielded unit / moving unit), from the next events. */
  private anchor(): { x: number; y: number } | null {
    for (const e of this.rest) {
      if (e.type === 'TURN_STARTED' || e.type === 'CARD_PLAYED') break;
      const id =
        e.type === 'UNIT_ATTACKED'
          ? e.targetId
          : e.type === 'SHIELD_GRANTED'
            ? e.unitId
            : e.type === 'UNIT_MOVED'
              ? e.unitId
              : null;
      if (id === null) continue;
      const u = this.o.units.get(id);
      if (u) return { x: u.x, y: u.y };
    }
    return null;
  }

  /**
   * V2.1 F03 card cast (presentation only — the engine already resolved the card):
   * 1. the card lifts out of its hand slot (opponent: hand HUD)       cardLift  80ms
   * 2. flies to the piece / target the effect lands on                cardFly  200ms
   * 3. short enlarge + ink stamp on that cell (overlaps the effect)   cardStamp 140ms
   * 4. shrinks into the discard pile (non-blocking) while a small name banner stays on the
   *    board edge; the move / attack / shield events then play as usual.
   * No full-screen card. Simple mode skips 1–3 (banner only).
   */
  private async castCard(id: CardId, mode: string, seat: Seat) {
    this.endCast();
    this.card = { id, mode };
    const c = CARDS[id];
    const t = c.type === '攻擊' ? 'atk' : c.type === '移動' ? 'mov' : 'tac';
    const ap = mode === 'GENERIC' && c.second ? c.second.ap : c.ap;
    const label = mode === 'GENERIC' ? (c.second?.label ?? '通用') : '專屬';
    if (!this.simple) {
      const src =
        seat === this.o.viewer && this.o.castFrom ? this.o.castFrom : this.hud(`hand-${seat}`);
      const br = this.o.board.getBoundingClientRect();
      const an = this.anchor();
      const pt = an ? this.cell(an.x, an.y) : null;
      const tx = br.left + (pt ? pt.cx : br.width / 2);
      const ty = br.top + (pt ? pt.cy : br.height / 2);
      const sx = src ? src.left + src.width / 2 : tx;
      const sy = src ? src.top + src.height / 2 : ty + (seat === this.o.viewer ? 200 : -200);
      const el = document.createElement('div');
      el.className = `fx-castcard card-${t} ${this.side(seat)}`;
      el.innerHTML = `<span class="fx-cast-ap">${ap}</span><b>${c.name}</b><small>${label}</small>`;
      el.style.left = `${tx}px`;
      el.style.top = `${ty}px`;
      this.global.appendChild(el);
      const at = (dx: number, dy: number, sc: number, r = 0) =>
        `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${sc}) rotate(${r}deg)`;
      // 1. lift
      this.anim(
        el,
        [
          { transform: at(sx - tx, sy - ty, 1), opacity: 0.9 },
          { transform: at(sx - tx, sy - ty - 16, 1.06), opacity: 1 },
        ],
        TIMING.cardLift,
        'ease-out',
      );
      await this.wait(TIMING.cardLift);
      // 2. fly to the landing cell
      this.anim(
        el,
        [{ transform: at(sx - tx, sy - ty - 16, 1.06, -4) }, { transform: at(0, 0, 0.82, 0) }],
        TIMING.cardFly,
      );
      await this.wait(TIMING.cardFly);
      // 3. enlarge + ink stamp
      this.anim(
        el,
        [{ transform: at(0, 0, 0.82) }, { transform: at(0, 0, 1.12) }, { transform: at(0, 0, 1) }],
        TIMING.cardStamp,
        'ease-out',
      );
      if (pt) {
        const ink = document.createElement('div');
        ink.className = `fx-ink card-${t}`;
        ink.style.left = `${pt.cx}px`;
        ink.style.top = `${pt.cy}px`;
        ink.style.setProperty('--s', `${pt.s * 1.5}px`);
        this.layer.appendChild(ink);
        this.anim(
          ink,
          [
            { transform: 'translate(-50%,-50%) scale(.35)', opacity: 0.75 },
            { transform: 'translate(-50%,-50%) scale(1.15)', opacity: 0 },
          ],
          TIMING.cardStamp * 3,
          'ease-out',
          true,
        );
      }
      // 4. stamp + exit into the discard pile run while the effect starts (non-blocking)
      const pile = this.hud(`pile-${seat}`);
      const dx = pile ? pile.left + pile.width / 2 - tx : 0;
      const dy = pile ? pile.top + pile.height / 2 - ty : -20;
      window.setTimeout(
        () =>
          this.anim(
            el,
            [
              { transform: at(0, 0, 1), opacity: 1 },
              { transform: at(dx, dy, 0.35), opacity: 0 },
            ],
            TIMING.discard,
            'ease-in',
            true,
          ),
        this.t(TIMING.cardStamp),
      );
      await this.wait(40);
    }
    // small name banner on the board edge while the effect plays (kept from V2)
    const bn = document.createElement('div');
    bn.className = `fx-cast card-${t}`;
    bn.innerHTML = `<span class="fx-cast-ap">${ap}</span><b>${c.name}</b><small>${label}</small>`;
    this.layer.appendChild(bn);
    this.cast = bn;
    this.anim(
      bn,
      [
        { opacity: 0, transform: 'translate(-50%, 6px)' },
        { opacity: 1, transform: 'translate(-50%, 0)' },
      ],
      160,
    );
  }
  private endCast() {
    const c = this.cast;
    if (c === null) return;
    this.cast = null;
    this.card = null;
    this.anim(
      c,
      [{ opacity: 1 }, { opacity: 0, transform: 'translate(-50%, -8px)' }],
      180,
      'ease-out',
      true,
    );
  }

  private apPulse(amount: number) {
    if (this.simple) return;
    const r = this.hud('ap');
    if (r === null) return;
    const el = document.createElement('div');
    el.className = 'fx-float fx-ap';
    el.textContent = `−${amount} AP`;
    el.style.left = `${r.left + r.width / 2}px`;
    el.style.top = `${r.top}px`;
    this.global.appendChild(el);
    this.anim(
      el,
      [
        { transform: 'translate(-50%, 4px)', opacity: 0 },
        { transform: 'translate(-50%, -8px)', opacity: 1, offset: 0.35 },
        { transform: 'translate(-50%, -18px)', opacity: 0 },
      ],
      TIMING.ap * 3,
      'ease-out',
      true,
    );
  }

  private async move(id: string, path: readonly { x: number; y: number }[], zoc: boolean) {
    const u = this.o.units.get(id);
    const el = this.els.get(id);
    if (!u || !el) return;
    const card = this.card?.id;
    const from = this.cell(u.x, u.y);
    const pts = this.simple ? [path[path.length - 1] ?? { x: u.x, y: u.y }] : path;
    const frames: Keyframe[] = [{ transform: 'translate(0,0)' }];
    pts.forEach((p, i) => {
      const c = this.cell(p.x, p.y);
      const f: Keyframe = {
        transform: `translate(${c.cx - from.cx}px, ${c.cy - from.cy}px)`,
        offset: (i + 1) / pts.length,
      };
      if (card === 'REPOSITION' && !this.simple) f['transform'] += ` rotate(${(i + 1) * 360}deg)`;
      frames.push(f);
    });
    const fast = card === 'GALLOP' || (u.type === 'CAVALRY' && path.length >= 2);
    const ms = this.simple
      ? 120
      : fast
        ? TIMING.gallop
        : Math.min(
            TIMING.moveMax,
            TIMING.moveBase + TIMING.movePerCell * Math.max(0, path.length - 1),
          );
    if (fast && !this.simple) {
      el.classList.add('fx-speed');
      const trail = this.fx('fx-trail', u.x, u.y, '', 0.9);
      const last = path[path.length - 1] ?? { x: u.x, y: u.y };
      const lc = this.cell(last.x, last.y);
      this.anim(
        trail,
        [
          { transform: 'translate(0,0)', opacity: 0.6 },
          { transform: `translate(${lc.cx - from.cx}px, ${lc.cy - from.cy}px)`, opacity: 0 },
        ],
        ms * 1.2,
        'ease-out',
        true,
      );
    }
    const a = this.anim(
      el,
      frames,
      ms,
      card === 'MARCH' ? 'cubic-bezier(.3,.6,.3,1)' : 'cubic-bezier(.2,.7,.2,1)',
    );
    await a.finished.catch(() => undefined);
    a.cancel();
    el.classList.remove('fx-speed');
    const end = path[path.length - 1];
    if (end) {
      u.x = end.x;
      u.y = end.y;
    }
    this.place(el, u.x, u.y);
    if (zoc && !this.simple) {
      const z = this.fx('fx-zoc', u.x, u.y, '<span>阻擊</span>');
      this.anim(
        z,
        [
          { opacity: 0, transform: 'scale(1.3)' },
          { opacity: 1, transform: 'scale(1)', offset: 0.3 },
          { opacity: 0 },
        ],
        520,
        'ease-out',
        true,
      );
    }
    // MARCH / REPOSITION second unit starts while the first settles.
  }

  private async attackWindup(aId: string, tId: string) {
    const a = this.o.units.get(aId);
    const t = this.o.units.get(tId);
    if (!a || !t) return;
    if (this.simple) return;
    const kind = ATTACK_KIND[a.type];
    const el = this.els.get(aId);
    const ac = this.cell(a.x, a.y);
    const tc = this.cell(t.x, t.y);
    const dx = tc.cx - ac.cx;
    const dy = tc.cy - ac.cy;
    if (kind === 'arrow') {
      const n = this.card?.id === 'ARROW_VOLLEY' ? 3 : 1;
      for (let i = 0; i < n; i += 1) this.arrow(a, t, i);
      if (el)
        this.anim(
          el,
          [
            { transform: 'none' },
            { transform: `translate(${-dx * 0.06}px, ${-dy * 0.06}px)` },
            { transform: 'none' },
          ],
          220,
        );
      await this.wait(TIMING.arrowFlight * (this.card?.id === 'ARROW_VOLLEY' ? 0.75 : 1));
      return;
    }
    const reach = kind === 'charge' ? 0.62 : kind === 'seal' ? 0.4 : 0.34;
    const windup = kind === 'charge' ? TIMING.chargeImpact : TIMING.meleeImpact;
    const total = kind === 'charge' ? TIMING.charge : TIMING.melee;
    if (el) {
      if (kind === 'charge') el.classList.add('fx-speed');
      this.anim(
        el,
        [
          { transform: 'none' },
          { transform: `translate(${dx * -0.08}px, ${dy * -0.08}px)`, offset: 0.2 },
          { transform: `translate(${dx * reach}px, ${dy * reach}px)`, offset: windup / total },
          { transform: 'none' },
        ],
        total,
      )
        .finished.then(() => el.classList.remove('fx-speed'))
        .catch(() => undefined);
    }
    await this.wait(windup);
  }

  private arrow(a: PUnit, t: PUnit, i: number) {
    const ac = this.cell(a.x, a.y);
    const tc = this.cell(t.x, t.y);
    const el = document.createElement('div');
    el.className = `fx-arrow ${this.side(a.owner)}`;
    el.style.left = `${ac.cx}px`;
    el.style.top = `${ac.cy}px`;
    this.layer.appendChild(el);
    const jitter = (i - 1) * ac.s * 0.14;
    const dx = tc.cx - ac.cx + jitter;
    const dy = tc.cy - ac.cy + jitter * 0.5;
    const lift = Math.min(90, Math.hypot(dx, dy) * 0.35);
    const frames: Keyframe[] = [];
    const N = 8;
    for (let k = 0; k <= N; k += 1) {
      const p = k / N;
      const x = dx * p;
      const y = dy * p - lift * 4 * p * (1 - p);
      const vx = dx;
      const vy = dy - lift * 4 * (1 - 2 * p);
      const ang = (Math.atan2(vy, vx) * 180) / Math.PI;
      frames.push({
        transform: `translate(${x}px, ${y}px) rotate(${ang}deg)`,
        opacity: k === N ? 0.2 : 1,
        offset: p,
      });
    }
    const delay = i * 70;
    window.setTimeout(
      () => this.anim(el, frames, TIMING.arrowFlight, 'cubic-bezier(.3,.1,.6,1)', true),
      this.t(delay),
    );
  }

  private async impact(e: Extract<PlayerEvent, { type: 'DAMAGE_RESOLVED' }>) {
    const t = this.o.units.get(e.targetId);
    const a = this.o.units.get(e.attackerId);
    if (!t) return;
    const el = this.els.get(t.id);
    // Overlapping feedback: slash + shake + number + HP + shield (ANIMATION_SPEC §4).
    if (!this.simple && a) {
      const kind = ATTACK_KIND[a.type];
      const heavy = e.cardBonus >= 2;
      const strong = e.cardBonus === 1;
      if (kind !== 'arrow')
        this.slash(
          t,
          this.side(a.owner),
          kind === 'seal'
            ? 'seal'
            : heavy
              ? 'heavy'
              : strong
                ? 'double'
                : kind === 'charge'
                  ? 'charge'
                  : 'single',
        );
      if (heavy) {
        const ring = this.fx('fx-ring heavy', t.x, t.y, '', 1.6);
        this.anim(
          ring,
          [
            { transform: 'scale(.3)', opacity: 0.9 },
            { transform: 'scale(1.2)', opacity: 0 },
          ],
          420,
          'ease-out',
          true,
        );
        this.anim(
          this.o.board,
          [
            { transform: 'none' },
            { transform: 'translate(3px,-2px)' },
            { transform: 'translate(-3px,2px)' },
            { transform: 'none' },
          ],
          220,
        );
      }
    }
    if (el && e.hpLoss > 0 && !this.simple) {
      this.anim(
        el,
        [
          { transform: 'none', filter: 'brightness(1)' },
          { transform: 'translateX(-4px)', filter: 'brightness(1.8)', offset: 0.25 },
          { transform: 'translateX(4px)', offset: 0.5 },
          { transform: 'none', filter: 'brightness(1)' },
        ],
        260,
      );
    }
    if (e.absorbedDamage > 0) {
      const s = this.fx('fx-shield-hit', t.x, t.y, `<span>擋 ${e.absorbedDamage}</span>`, 1.1);
      this.anim(
        s,
        [
          { opacity: 0, transform: 'scale(.7)' },
          { opacity: 1, transform: 'scale(1)', offset: 0.3 },
          { opacity: 0, transform: 'scale(1.15)' },
        ],
        TIMING.shield * 1.4,
        'ease-out',
        true,
      );
    }
    // number
    const parts: string[] = [];
    if (e.hpLoss > 0) parts.push(`<b>−${e.hpLoss}</b>`);
    else parts.push('<b class="blocked">0</b>');
    if (e.counterBonus > 0) parts.push('<i class="tag tag-counter">相剋 +1</i>');
    if (e.cardBonus > 0) parts.push(`<i class="tag tag-card">卡牌 +${e.cardBonus}</i>`);
    const num = this.fx('fx-num', t.x, t.y, parts.join(''), 1);
    this.anim(
      num,
      [
        { transform: 'translateY(6px) scale(.8)', opacity: 0 },
        { transform: 'translateY(-6px) scale(1.12)', opacity: 1, offset: 0.25 },
        { transform: 'translateY(-14px) scale(1)', opacity: 1, offset: 0.7 },
        { transform: 'translateY(-22px)', opacity: 0 },
      ],
      TIMING.damage * 1.4,
      'ease-out',
      true,
    );
    // HP / shield (formal values from the event)
    t.hp = e.remainingHp;
    t.shield = e.remainingShield;
    this.refresh(t);
    const pip = this.els.get(t.id)?.querySelector('.hp');
    if (pip && !this.simple)
      this.anim(pip, [{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], 260);
    // V2.1: damage and hit reaction overlap — a kill hands over to the death fade almost at once
    await this.wait(TIMING.damage * (e.killed ? 0.15 : 0.45));
  }

  private slash(t: PUnit, side: string, kind: 'single' | 'double' | 'heavy' | 'seal' | 'charge') {
    const svg =
      kind === 'seal'
        ? `<svg viewBox="0 0 100 100"><rect class="seal-box" x="22" y="22" width="56" height="56" rx="6"/><text x="50" y="64" text-anchor="middle">王</text><path class="stroke" d="M12 88 L88 12"/></svg>`
        : kind === 'double'
          ? `<svg viewBox="0 0 100 100"><path class="stroke" d="M10 80 L90 18"/><path class="stroke s2" d="M14 92 L92 30"/></svg>`
          : kind === 'charge'
            ? `<svg viewBox="0 0 100 100"><path class="stroke" d="M6 50 Q50 40 94 52"/><path class="stroke s2" d="M10 66 Q52 56 90 70"/></svg>`
            : `<svg viewBox="0 0 100 100"><path class="stroke" d="M12 86 Q46 54 88 14"/></svg>`;
    const el = this.fx(`fx-slash ${side} ${kind}`, t.x, t.y, svg, kind === 'heavy' ? 1.5 : 1.25);
    for (const p of el.querySelectorAll('.stroke')) {
      this.anim(
        p,
        [{ strokeDashoffset: '160' }, { strokeDashoffset: '0' }],
        170,
        'cubic-bezier(.5,0,.2,1)',
      );
    }
    if (kind === 'seal')
      this.anim(
        el,
        [
          { transform: 'scale(1.6)', opacity: 0 },
          { transform: 'scale(1)', opacity: 1, offset: 0.4 },
          { opacity: 1, offset: 0.7 },
          { opacity: 0 },
        ],
        520,
        'ease-out',
        true,
      );
    else
      this.anim(
        el,
        [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
        420,
        'ease-out',
        true,
      );
  }

  private async death(id: string) {
    const u = this.o.units.get(id);
    const el = this.els.get(id);
    if (!u || !el) return;
    if (!this.simple) {
      const blot = this.fx('fx-blot', u.x, u.y, '', 1.2);
      this.anim(
        blot,
        [
          { transform: 'scale(.2)', opacity: 0.85 },
          { transform: 'scale(1)', opacity: 0.55, offset: 0.5 },
          { transform: 'scale(1.1)', opacity: 0 },
        ],
        TIMING.death * 1.4,
        'ease-out',
        true,
      );
    }
    const a = this.anim(
      el,
      [
        { transform: 'scale(1)', opacity: 1, filter: 'blur(0)' },
        { transform: 'scale(.7) rotate(-8deg)', opacity: 0, filter: 'blur(4px) grayscale(1)' },
      ],
      this.simple ? 200 : TIMING.death,
      'ease-in',
    );
    // only the first 40% blocks; the fade finishes while the next step starts (V2.1 overlap)
    this.els.delete(id);
    this.o.units.delete(id);
    a.finished.then(() => el.remove()).catch(() => el.remove());
    await this.wait(TIMING.death * 0.4);
  }

  private async shieldUp(id: string, value: number) {
    const u = this.o.units.get(id);
    if (!u) return;
    u.shield = value;
    this.refresh(u);
    if (this.simple) return;
    const ring = this.fx(`fx-ring shield ${this.side(u.owner)}`, u.x, u.y, '', 1.2);
    this.anim(
      ring,
      [
        { transform: 'scale(.4)', opacity: 0 },
        { transform: 'scale(1)', opacity: 1, offset: 0.5 },
        { transform: 'scale(1.1)', opacity: 0 },
      ],
      TIMING.shield * 1.5,
      'ease-out',
      true,
    );
    const b = this.els.get(id)?.querySelector('.shield-badge');
    if (b)
      this.anim(
        b,
        [
          { transform: 'scale(0)' },
          { transform: 'scale(1.4)', offset: 0.6 },
          { transform: 'scale(1)' },
        ],
        TIMING.shield,
      );
    await this.wait(TIMING.shield);
  }

  /** Cards flying between HUD spots (deck → hand, hand → pile). null = face-down (opponent / hidden). */
  private async fly(
    from: string,
    to: string,
    cards: readonly (CardId | null)[],
    ms: number,
    faceIfOwn: boolean,
  ) {
    if (this.simple) return;
    const a = this.hud(from);
    const b = this.hud(to);
    if (a === null || b === null) return;
    cards.forEach((def, i) => {
      const el = document.createElement('div');
      el.className = `fx-card ${def === null ? 'back' : ''}`;
      el.innerHTML =
        def === null || !faceIfOwn
          ? def === null
            ? ''
            : `<b>${CARDS[def].name}</b>`
          : `<b>${CARDS[def].name}</b>`;
      el.style.left = `${a.left + a.width / 2}px`;
      el.style.top = `${a.top + a.height / 2}px`;
      this.global.appendChild(el);
      const dx = b.left + b.width / 2 - (a.left + a.width / 2) + i * 14;
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      window.setTimeout(
        () =>
          this.anim(
            el,
            [
              { transform: 'translate(-50%,-50%) scale(.6) rotate(-8deg)', opacity: 0 },
              {
                transform: `translate(calc(-50% + ${dx * 0.5}px), calc(-50% + ${dy * 0.5 - 30}px)) scale(1)`,
                opacity: 1,
                offset: 0.5,
              },
              {
                transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.7)`,
                opacity: 0.2,
              },
            ],
            ms * 1.4,
            'cubic-bezier(.3,.6,.3,1)',
            true,
          ),
        this.t(i * 80),
      );
    });
    await this.wait(ms * 0.8 + cards.length * 40);
  }

  private async convert(seat: Seat, source: CardId) {
    // CARDS_DRAWN (replacement) was already played; now the source card goes to the pile.
    await this.fly(`hand-${seat}`, `pile-${seat}`, [source], TIMING.conversion * 0.5, true);
    if (this.simple) return;
    const r = this.hud(`conv-${seat}`);
    if (r) {
      const el = document.createElement('div');
      el.className = 'fx-float fx-conv';
      el.textContent = '轉換已使用';
      el.style.left = `${r.left + r.width / 2}px`;
      el.style.top = `${r.top}px`;
      this.global.appendChild(el);
      this.anim(
        el,
        [
          { opacity: 0, transform: 'translate(-50%,0)' },
          { opacity: 1, transform: 'translate(-50%,-10px)', offset: 0.3 },
          { opacity: 0, transform: 'translate(-50%,-16px)' },
        ],
        700,
        'ease-out',
        true,
      );
    }
    await this.wait(TIMING.conversion * 0.3);
  }

  private async turnBanner(seat: Seat, turn: number) {
    if (this.simple) return;
    const el = document.createElement('div');
    el.className = `fx-turn ${this.side(seat)}`;
    el.innerHTML = `<b>${this.o.sideName(seat)}的回合</b><small>第 ${turn} 回合</small>`;
    this.layer.appendChild(el);
    this.anim(
      el,
      [
        { transform: 'translate(-60%,-50%)', opacity: 0 },
        { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.3 },
        { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.7 },
        { transform: 'translate(-40%,-50%)', opacity: 0 },
      ],
      TIMING.turn * 2.2,
      'ease-in-out',
      true,
    );
    await this.wait(TIMING.turn);
  }

  private async loneKing(seat: Seat, final: boolean) {
    const king = [...this.o.units.values()].find((u) => u.owner === seat && u.type === 'KING');
    const el = document.createElement('div');
    el.className = `fx-lk ${final ? 'final' : ''} ${this.side(seat)}`;
    el.innerHTML = `<span class="fx-lk-seal">孤</span><b>${final ? '最後一回合' : `${this.o.sideName(seat)}只剩主帥`}</b><small>${final ? '本回合結束時未斬首或攻陷本陣即判負' : '倒數 5 個己方回合・仍可反擊獲勝'}</small>`;
    this.layer.appendChild(el);
    this.anim(
      el,
      [
        { transform: 'translate(-50%,-50%) scale(1.25)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.25 },
        { opacity: 1, offset: 0.75 },
        { opacity: 0 },
      ],
      (final ? TIMING.finalWarn : TIMING.loneKing) * 2.4,
      'ease-out',
      true,
    );
    if (king && !this.simple) {
      const ring = this.fx(`fx-ring lk ${final ? 'final' : ''}`, king.x, king.y, '', 1.3);
      this.anim(
        ring,
        [
          { transform: 'scale(.6)', opacity: 0 },
          { transform: 'scale(1)', opacity: 1, offset: 0.4 },
          { transform: 'scale(1.25)', opacity: 0 },
        ],
        final ? TIMING.finalWarn * 1.6 : TIMING.loneKing * 1.6,
        'ease-out',
        true,
      );
    }
    await this.wait(final ? TIMING.finalWarn : TIMING.loneKing);
  }

  private async finale(r: GameResult) {
    const v = this.o.viewer;
    const text =
      r.reason === 'KING_KILLED'
        ? '斬首'
        : r.reason === 'BASE_CAPTURED'
          ? '攻陷'
          : r.reason === 'LONE_KING_TIMEOUT'
            ? '孤王'
            : r.kind === 'DRAW'
              ? '和'
              : r.reason === 'SURRENDER'
                ? '降'
                : '負';
    const tone = r.kind === 'DRAW' ? 'draw' : r.winner === v ? 'win' : 'lose';
    if (r.reason === 'KING_KILLED' && !this.simple) {
      const sweep = document.createElement('div');
      sweep.className = `fx-sweep ${tone}`;
      sweep.innerHTML =
        '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="stroke" d="M-5 92 Q50 52 105 8"/></svg>';
      this.layer.appendChild(sweep);
      const p = sweep.querySelector('.stroke');
      if (p)
        this.anim(
          p,
          [{ strokeDashoffset: '160' }, { strokeDashoffset: '0' }],
          260,
          'cubic-bezier(.6,0,.2,1)',
        );
      this.anim(
        sweep,
        [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0.0 }],
        TIMING.finale,
        'ease-out',
        true,
      );
      await this.wait(200);
    }
    if (r.kind === 'DRAW' && !this.simple) {
      const wash = document.createElement('div');
      wash.className = 'fx-wash';
      this.layer.appendChild(wash);
      this.anim(
        wash,
        [{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }],
        TIMING.finale,
        'ease-in-out',
        true,
      );
    }
    const stamp = document.createElement('div');
    stamp.className = `fx-stamp ${tone}`;
    stamp.innerHTML = `<span>${text}</span>`;
    this.layer.appendChild(stamp);
    this.anim(
      stamp,
      [
        { transform: 'translate(-50%,-50%) scale(2.2) rotate(-14deg)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(.95) rotate(-6deg)', opacity: 1, offset: 0.22 },
        { transform: 'translate(-50%,-50%) scale(1) rotate(-6deg)', opacity: 1, offset: 0.85 },
        { transform: 'translate(-50%,-50%) scale(1) rotate(-6deg)', opacity: 0 },
      ],
      this.simple ? 500 : TIMING.finale,
      'cubic-bezier(.2,.9,.2,1)',
    );
    await this.wait(this.simple ? 500 : TIMING.finale);
  }
}

// ---------------------------------------------------------------- deployment / reveal (no events needed)

/** Seal stamp over the viewer's own deployment rows (only data the viewer already has). */
export async function playLockStamp(board: HTMLElement, mode: AnimMode, signal: AbortSignal) {
  if (mode === 'simple') return;
  const el = document.createElement('div');
  el.className = 'fx-lock';
  el.innerHTML = '<span>鎖</span><small>已鎖定佈陣</small>';
  board.appendChild(el);
  const k = mode === 'fast' ? 0.5 : 1;
  el.animate(
    [
      { transform: 'translate(-50%,-50%) scale(1.8) rotate(-12deg)', opacity: 0 },
      { transform: 'translate(-50%,-50%) scale(1) rotate(-6deg)', opacity: 1, offset: 0.35 },
      { opacity: 1, offset: 0.8 },
      { opacity: 0 },
    ],
    { duration: TIMING.lock * 2 * k, fill: 'forwards', easing: 'cubic-bezier(.2,.9,.2,1)' },
  );
  await sleep(TIMING.lock * 2 * k, signal);
  el.remove();
}
