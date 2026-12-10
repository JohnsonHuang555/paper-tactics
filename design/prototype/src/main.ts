/**
 * 紙上談兵 Paper Tactics — Phase 2 interactive prototype (NOT product code).
 *
 * Rendering reads only: PlayerView, the viewer's legal actions, projected events and
 * engine dry-run previews, all handed out by LocalHost (authority.ts). No rule is
 * re-implemented here. Vanilla TS + template strings on purpose: Phase 3 decides the
 * production framework; this file is a reference for states and interactions.
 */
import {
  getLoneKingCountdowns,
  type BattleView,
  type CardId,
  type CardInstance,
  type DeploymentView,
  type GameResult,
  type LoneKingCountdown,
  type MatchAction,
  type PlayerEvent,
  type PlayerView,
  type Position,
  type PlayCardAction,
  type RevealView,
  type Ruleset,
  type Seat,
  type UnitType,
  type ViewUnit,
} from '../../../src/game';
import { LocalHost, type Preview } from './authority';
import {
  DEFAULT_PROTO_RULESET,
  DEFAULT_TURN_TIME,
  PROTO_RULESETS,
  TURN_TIME_OPTIONS,
  V1_4_PLAYTEST,
  type ProtoRulesetId,
  type TurnTime,
} from './rulesets';
import { Stage, playLockStamp, type AnimMode, type Extra, type PUnit } from './anim';
import { DEMOS, type Demo } from './showcase';
import {
  allCardCandidates,
  cardCandidates,
  declaration,
  parseKey,
  posKey,
  stepLabels,
  tokens,
  type CardUse,
  type Tok,
} from './cards';
import { SCENARIOS, scenarioById, type Scenario } from './scenarios';
import {
  CARDS,
  CARD_ORDER,
  PRESET_DESC,
  PRESET_NAME,
  REASON_TEXT,
  UNIT_ATTACK,
  UNIT_COUNTER,
  UNIT_GLYPH,
  unitMoveText,
  UNIT_NAME,
  UNIT_ROLE,
} from './text';

/** Active ruleset of the current match (prototype default: v1.4-playtest; v1.3 kept). */
let RULES: Ruleset = V1_4_PLAYTEST;
const W = RULES.board.width;
const H = RULES.board.height;
const AI_SEAT: Seat = 1;
const UNIT_TYPES: readonly UnitType[] = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'];

// ============================================================== state

type Mode = 'ai' | 'hotseat' | 'view';
type Sel =
  | { kind: 'none' }
  | { kind: 'unit'; id: string }
  | { kind: 'card'; id: string; use: CardUse | null; picks: string[] };

interface Session {
  host: LocalHost;
  mode: Mode;
  scenario: Scenario | null;
  viewer: Seat;
  mask: null | { to: Seat; reason: 'deploy' | 'turn' };
  sel: Sel;
  pendingAttack: null | { unitId: string; targetId: string };
  deployPick: null | { kind: 'type'; type: UnitType } | { kind: 'unit'; id: string };
  discardSel: string[];
  sheet: null | 'log' | 'unit' | 'card' | 'menu' | 'piles';
  detailCard: string | null;
  aiBusy: boolean;
  aiThinking: boolean;
  toast: null | { text: string; kind: 'info' | 'warn' | 'good' };
  timer: { endsAt: number; left: number; key: string };
  confirmSurrender: boolean;
  fresh: string | null;
  convertSteps: number;
  revealStarted: boolean;
  /** Presentation snapshot taken right before an engine mutation (animation input). */
  /** Turn time of THIS match (null = 不限時). Fixed at match start; deployment stays 60 s. */
  turnSeconds: number | null;
  /** Differing complete effects for the same picks → small in-place chooser (V2 §5). */
  modePick: PlayCardAction[] | null;
  /** First empty click during an unfinished multi-step declaration only arms the cancel. */
  cancelArmed: boolean;
  animFrom: null | {
    units: PUnit[];
    lk: LoneKingCountdown[];
    seq: number;
    castFrom: DOMRect | null;
  };
  /** Running animation (input locked) — abort = skip to the formal PlayerView. */
  anim: AbortController | null;
}

const settings = {
  speed: 1 as 0 | 1 | 2,
  confirmAttack: false,
  reduceMotion: false,
  highContrast: false,
  largeText: false,
  sound: false,
  timerPaused: false,
  /** Match settings chosen BEFORE a match (V2 §2); fixed for the whole match. */
  ruleset: DEFAULT_PROTO_RULESET as ProtoRulesetId,
  turnTime: DEFAULT_TURN_TIME as TurnTime,
};
try {
  const s = localStorage.getItem('pt-proto-settings-v2');
  if (s !== null) Object.assign(settings, JSON.parse(s));
} catch {
  /* storage unavailable: keep defaults */
}
const saveSettings = () => {
  try {
    localStorage.setItem('pt-proto-settings-v2', JSON.stringify(settings));
  } catch {
    /* ignore */
  }
};

let S: Session | null = null;
const root = document.getElementById('app') as HTMLElement;
const mq = window.matchMedia('(max-width: 760px)');
const isMobile = () => mq.matches;

// ============================================================== helpers

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');
const sideName = (seat: Seat, viewer: Seat, mode: Mode) =>
  mode === 'hotseat'
    ? `玩家 ${seat + 1}`
    : seat === viewer
      ? '你'
      : mode === 'ai' || mode === 'view'
        ? '對手（AI）'
        : '對手';
const shortSide = (seat: Seat, viewer: Seat) => (seat === viewer ? '己方' : '敵方');
/** Own side at the bottom: Seat 0 (y = 0 back row) is flipped; Seat 1 is drawn as-is. x is never mirrored. */
const fromScreen = (col: number, row: number, viewer: Seat): Position => ({
  x: col,
  y: viewer === 0 ? H - 1 - row : row,
});
const COLS = 'abcdefg';
const cellName = (p: Position) => `${COLS[p.x] ?? '?'}${p.y + 1}`;

const icon = (name: string, size = 18) => {
  const paths: Record<string, string> = {
    move: '<circle cx="12" cy="12" r="7"/>',
    attack:
      '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
    shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
    pause: '<path d="M9 6v12M15 6v12"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>',
    log: '<path d="M5 6h14M5 12h14M5 18h9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    flag: '<path d="M6 21V4M6 4h11l-2 4 2 4H6"/>',
    swap: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
    star: '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6L3.4 9.3l6-.7z"/>',
    gate: '<path d="M4 20V9l8-5 8 5v11M9 20v-6h6v6"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff:
      '<path d="M3 3l18 18M10.6 6.1A9.9 9.9 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.3-1"/>',
    undo: '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    stop: '<path d="M5 5l14 14"/><circle cx="12" cy="12" r="8"/>',
    cards: '<rect x="4" y="5" width="11" height="15" rx="2"/><path d="M9 3h9a2 2 0 0 1 2 2v13"/>',
    deck: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4v16"/>',
    trash: '<path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5"/>',
    users:
      '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 4a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    globe:
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    trophy:
      '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4a3 3 0 0 0 4 4M16 6h4a3 3 0 0 1-4 4M12 13v4M8 20h8"/>',
    hourglass:
      '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>',
  };
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ''}</svg>`;
};

const btn = (
  label: string,
  act: string,
  o: {
    kind?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'seal';
    disabled?: boolean;
    ic?: string;
    data?: Record<string, string>;
    title?: string;
    cls?: string;
    size?: 'sm' | 'lg';
  } = {},
) => {
  const data = Object.entries(o.data ?? {})
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join('');
  return `<button type="button" class="${cls('btn', `btn-${o.kind ?? 'secondary'}`, o.size && `btn-${o.size}`, o.cls)}" data-act="${act}"${data}${o.disabled === true ? ' disabled aria-disabled="true"' : ''}${o.title !== undefined ? ` title="${esc(o.title)}"` : ''}>${o.ic !== undefined ? icon(o.ic) : ''}<span>${label}</span></button>`;
};

// ============================================================== components

const hpPips = (hp: number, max: number) =>
  `<span class="hp" role="img" aria-label="HP ${hp} / ${max}">${Array.from({ length: max }, (_, i) => `<i class="${i < hp ? 'on' : 'off'}"></i>`).join('')}</span>`;

const shieldBadge = (n: number) =>
  n > 0
    ? `<span class="shield-badge" title="護盾 ${n}" aria-label="護盾 ${n}">${icon('shield', 12)}<b>${n}</b></span>`
    : '';

function pieceHTML(
  u: Pick<ViewUnit, 'id' | 'owner' | 'type' | 'hp' | 'maxHp' | 'shield'>,
  viewer: Seat,
  o: {
    moved?: boolean;
    attacked?: boolean;
    selected?: boolean;
    big?: boolean;
    ghost?: boolean;
  } = {},
) {
  const own = u.owner === viewer;
  return `<span class="${cls('piece', own ? 'own' : 'enemy', u.type === 'KING' && 'king', o.selected && 'selected', o.ghost && 'ghost', o.big && 'big', (o.moved || o.attacked) && 'spent')}" data-unit="${esc(u.id)}" aria-hidden="true">
    <span class="glyph">${UNIT_GLYPH[u.type]}</span>
    ${hpPips(u.hp, u.maxHp)}
    ${shieldBadge(u.shield)}
    ${o.moved || o.attacked ? `<span class="spent-tags">${o.moved ? '<em title="本回合已移動">移</em>' : ''}${o.attacked ? '<em title="本回合已攻擊">攻</em>' : ''}</span>` : ''}
  </span>`;
}

const apHTML = (ap: number, max: number, label = true) =>
  `<span class="ap" role="img" aria-label="AP ${ap} / ${max}">${label ? '<span class="ap-label">AP</span>' : ''}${Array.from({ length: Math.max(max, ap) }, (_, i) => `<i class="${i < ap ? 'on' : 'off'}"></i>`).join('')}<b class="ap-num">${ap}</b></span>`;

/** Effective limit in seconds for the current phase (null = 不限時). */
function phaseSeconds(): number | null {
  if (S === null) return null;
  return S.host.kind === 'DEPLOYMENT' ? RULES.deployment.durationSeconds : S.turnSeconds;
}
/** The review-only pause applies to scenarios only, never to a real match (V2 §2). */
const reviewPaused = () => settings.timerPaused && S !== null && S.scenario !== null;

function timerHTML(kind: 'turn' | 'deploy') {
  if (kind === 'turn' && S !== null && S.turnSeconds === null) {
    return `<span class="timer unlimited" role="timer" title="不限時：不會回合超時，也不會因超時判負"><b aria-hidden="true">∞</b><span>不限時</span></span>`;
  }
  const left = S === null ? 0 : Math.max(0, Math.ceil(S.timer.left / 1000));
  const total = kind === 'turn' ? (S?.turnSeconds ?? 45) : RULES.deployment.durationSeconds;
  const warn = left <= 10;
  const paused = reviewPaused();
  return `<span class="${cls('timer', warn && !paused && 'warn', paused && 'paused')}" data-timer role="timer" aria-live="off" title="${paused ? '原型：計時已暫停（只限審查情境）' : `剩餘時間（本局每回合 ${total} 秒）`}">
    ${icon(paused ? 'pause' : 'clock', 16)}<b data-timer-text>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>
    <span class="timer-bar"><i data-timer-bar style="width:${(100 * left) / total}%"></i></span>
  </span>`;
}

function cardFace(
  def: CardId,
  o: {
    id?: string;
    disabled?: boolean;
    reason?: string;
    selected?: boolean;
    size?: 'sm' | 'md' | 'lg';
    fresh?: boolean;
    discard?: boolean;
    mark?: string;
    act?: string;
  } = {},
) {
  const c = CARDS[def];
  const t = c.type === '攻擊' ? 'atk' : c.type === '移動' ? 'mov' : 'tac';
  const tag = o.act !== undefined ? 'button' : 'div';
  return `<${tag} ${tag === 'button' ? 'type="button"' : ''} class="${cls('card', `card-${t}`, `card-${o.size ?? 'md'}`, o.disabled && 'disabled', o.selected && 'selected', o.fresh && 'fresh', o.discard && 'to-discard')}" ${o.act !== undefined ? `data-act="${o.act}"` : ''} ${o.id !== undefined ? `data-card="${esc(o.id)}"` : ''} aria-label="${esc(`${c.name}，${c.type}卡，${c.ap} AP。${c.exclusive}${c.second ? ` 第二種用法：${c.second.label} ${c.second.ap} AP。` : ''}${o.disabled === true && o.reason !== undefined ? ` 目前不可用：${o.reason}` : ''}`)}" ${o.selected === true ? 'aria-pressed="true"' : ''}>
    <span class="card-top"><span class="card-type">${c.type}</span><span class="card-ap" title="${c.ap} AP">${c.ap}</span></span>
    <span class="card-name">${c.name}</span>
    <span class="card-eff">${c.exclusiveShort}</span>
    ${c.second !== null ? `<span class="card-second">${c.second.ap === 0 ? '<b class="zero">0 AP</b>' : ''}${c.second.label}</span>` : '<span class="card-second muted">單一效果</span>'}
    <span class="card-units">${c.units}</span>
    ${o.mark !== undefined ? `<span class="card-mark">${o.mark}</span>` : ''}
    ${o.disabled === true && o.reason !== undefined ? `<span class="card-reason">${esc(o.reason)}</span>` : ''}
  </${tag}>`;
}

function cardDetail(def: CardId) {
  const c = CARDS[def];
  return `<div class="card-detail">
    <div class="cd-head"><span class="cd-name">${c.name}</span><span class="cd-id">${def}</span><span class="badge">${c.type}卡</span><span class="badge">牌組 ×${c.count}</span></div>
    <dl class="cd-rows">
      <dt>專屬效果 <span class="ap-chip">${c.ap} AP</span></dt><dd>${c.exclusive}</dd>
      ${c.second !== null ? `<dt>${c.second.label} <span class="ap-chip ${c.second.ap === 0 ? 'zero' : ''}">${c.second.ap} AP</span></dt><dd>${c.second.text}</dd>` : ''}
      <dt>適用兵種</dt><dd>${c.units}</dd>
      <dt>使用條件</dt><dd>${c.condition}</dd>
    </dl>
  </div>`;
}

// ============================================================== derived (battle)

interface Ctx {
  v: BattleView;
  legal: readonly MatchAction[];
  myTurn: boolean;
  actionPhase: boolean;
  discardPhase: boolean;
  finished: boolean;
  units: Map<string, ViewUnit>;
  at: Map<string, ViewUnit>;
  countdowns: LoneKingCountdown[];
}

/** Every unit this viewer has seen (so the log can name units after they are removed). */
const seenUnits = new Map<string, ViewUnit>();
function ctx(): Ctx | null {
  if (S === null) return null;
  const v = S.host.view(S.viewer);
  if (v.phase !== 'BATTLE' && v.phase !== 'FINISHED') return null;
  const units = new Map(v.units.map((u) => [u.id, u]));
  for (const u of v.units) seenUnits.set(u.id, u);
  const at = new Map(v.units.map((u) => [posKey(u.position), u]));
  const finished = v.phase === 'FINISHED' || v.result !== null;
  const myTurn = !finished && v.turn.activeSeat === S.viewer && isHuman(S.viewer);
  return {
    v,
    legal: myTurn ? S.host.legal(S.viewer) : [],
    myTurn,
    actionPhase: myTurn && v.turn.phase === 'ACTION',
    discardPhase: myTurn && v.turn.phase === 'DISCARD',
    finished,
    units,
    at,
    countdowns: getLoneKingCountdowns(v, RULES),
  };
}

const isHuman = (seat: Seat) => S !== null && (S.mode === 'hotseat' || seat !== AI_SEAT);

function unitOptions(c: Ctx, unitId: string) {
  const moves = c.legal.filter(
    (a): a is Extract<MatchAction, { type: 'BASIC_MOVE' }> =>
      a.type === 'BASIC_MOVE' && a.unitId === unitId,
  );
  const attacks = c.legal.filter(
    (a): a is Extract<MatchAction, { type: 'BASIC_ATTACK' }> =>
      a.type === 'BASIC_ATTACK' && a.unitId === unitId,
  );
  return { moves, attacks };
}

function unitBlockReason(c: Ctx, u: ViewUnit): string[] {
  const out: string[] = [];
  if (u.owner !== S?.viewer) return out;
  if (c.finished) return ['對局已結束'];
  if (!c.myTurn) return ['不是你的回合'];
  if (c.discardPhase) return ['棄牌階段：不可移動或攻擊'];
  const ap = c.v.turn.actionPoints;
  const moved = c.v.turn.movedUnitIds.includes(u.id);
  const attacked = c.v.turn.attackedUnitIds.includes(u.id);
  if (ap < 1) out.push('AP 不足：基本移動與攻擊各需 1 AP');
  if (moved) out.push('本回合已移動');
  if (attacked) out.push('本回合已攻擊');
  return out;
}

const previewCache = new Map<string, Preview | null>();
function preview(a: MatchAction): Preview | null {
  if (S === null) return null;
  const k = JSON.stringify(a);
  if (!previewCache.has(k)) previewCache.set(k, S.host.preview(a));
  return previewCache.get(k) ?? null;
}
const isWinFor = (p: Preview | null, seat: Seat) =>
  p?.result?.kind === 'WIN' && p.result.winner === seat;

// ============================================================== router

function route(): string {
  return location.hash.replace(/^#/, '') || '/';
}

function go(hash: string) {
  if (location.hash === `#${hash}`) render();
  else location.hash = hash;
}

window.addEventListener('hashchange', () => {
  const r = route();
  if (r.startsWith('/s/')) startScenario(r.slice(3));
  else render();
});
mq.addEventListener('change', () => render());

// ============================================================== session lifecycle

function newSession(
  host: LocalHost,
  mode: Mode,
  scenario: Scenario | null,
  turnSeconds: number | null = 45,
): Session {
  RULES = host.rules;
  previewCache.clear();
  seenUnits.clear();
  return {
    host,
    mode,
    scenario,
    viewer: 0,
    mask: null,
    sel: { kind: 'none' },
    pendingAttack: null,
    deployPick: null,
    discardSel: [],
    sheet: null,
    detailCard: null,
    aiBusy: false,
    aiThinking: false,
    toast: null,
    timer: { endsAt: 0, left: 0, key: '' },
    confirmSurrender: false,
    fresh: null,
    convertSteps: 0,
    revealStarted: false,
    animFrom: null,
    anim: null,
    turnSeconds,
    modePick: null,
    cancelArmed: false,
  };
}

function startMatch(mode: 'ai' | 'hotseat') {
  const seed = (Date.now() & 0x7fffffff) >>> 0;
  S = newSession(
    LocalHost.newMatch(seed, PROTO_RULESETS[settings.ruleset]),
    mode,
    null,
    settings.turnTime,
  );
  settings.timerPaused = false; // review-only pause never applies to a real match
  if (mode === 'ai') window.setTimeout(aiDeploy, 2600);
  go('/play');
}

function startScenario(id: string) {
  const sc = scenarioById(id);
  if (sc === undefined) {
    go('/review');
    return;
  }
  S = newSession(sc.build(), sc.mode, sc, sc.turnSeconds === undefined ? 45 : sc.turnSeconds);
  if (sc.mode === 'view') settings.timerPaused = true;
  const u = sc.ui;
  const v = S.host.view(0);
  if (u !== undefined && (v.phase === 'BATTLE' || v.phase === 'FINISHED')) {
    const hand = v.own?.hand ?? [];
    const inst = (def: CardId) => hand.find((c) => c.definitionId === def)?.id;
    if (u.unit !== undefined) S.sel = { kind: 'unit', id: u.unit };
    if (u.target !== undefined && u.unit !== undefined)
      S.pendingAttack = { unitId: u.unit, targetId: u.target };
    if (u.card !== undefined) {
      const id = inst(u.card);
      if (id !== undefined) {
        if (u.sheet === 'card') {
          S.detailCard = id;
          S.sheet = 'card';
        } else {
          S.sel = {
            kind: 'card',
            id,
            use: u.mode ?? (ctx() !== null ? defaultUse(ctx() as Ctx, id, u.card) : 'EXCLUSIVE'),
            picks: [...(u.picks ?? [])],
          };
        }
      }
    }
    if (u.discard !== undefined) {
      const used = new Set<string>();
      for (const d of u.discard) {
        const c = hand.find((x) => x.definitionId === d && !used.has(x.id));
        if (c !== undefined) used.add(c.id);
      }
      S.discardSel = [...used];
    }
    if (u.sheet === 'log' || u.sheet === 'unit') S.sheet = u.sheet;
    if (u.toast !== undefined) S.toast = { text: u.toast, kind: 'warn' };
  }
  resetTimer();
  render();
  if (S.mode === 'ai') maybeRunAi();
}

function resetTimer() {
  if (S === null) return;
  const k = S.host.kind;
  void k;
  const sec = phaseSeconds();
  const ms = sec === null ? Number.POSITIVE_INFINITY : sec * 1000;
  S.timer = { endsAt: performance.now() + ms, left: ms, key: timerKey() };
}
function timerKey(): string {
  if (S === null) return '';
  const v = S.host.view(S.viewer);
  if (v.phase === 'BATTLE') return `t${v.turn.turnNumber}`;
  return v.phase;
}

window.setInterval(() => {
  if (S === null) return;
  const k = timerKey();
  if (k !== S.timer.key) resetTimer();
  if (phaseSeconds() === null) return; // 不限時: no countdown, no timeout, no AFK
  if (reviewPaused() || S.mask !== null) {
    S.timer.endsAt = performance.now() + S.timer.left;
  } else {
    S.timer.left = Math.max(0, S.timer.endsAt - performance.now());
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-timer]')) {
    const left = Math.ceil(S.timer.left / 1000);
    const t = el.querySelector('[data-timer-text]');
    if (t !== null)
      t.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const total = phaseSeconds() ?? 1;
    const bar = el.querySelector<HTMLElement>('[data-timer-bar]');
    if (bar !== null) bar.style.width = `${(100 * left) / total}%`;
    el.classList.toggle('warn', left <= 10 && !reviewPaused());
  }
  if (!reviewPaused() && S.mask === null && S.timer.left <= 0) onTimeout();
}, 250);

function onTimeout() {
  if (S === null) return;
  const k = S.host.kind;
  if (k === 'DEPLOYMENT') {
    S.host.deploymentTimeout();
    toast('佈陣時間到：系統已自動補足並鎖定（不判負）', 'warn');
  } else if (k === 'BATTLE') {
    const v = S.host.view(S.viewer);
    if (v.phase === 'BATTLE' && !isHuman(v.turn.activeSeat)) return; // AI turns never wait on the clock here
    markAnim();
    S.host.turnTimeout();
    S.sel = { kind: 'none' };
    S.discardSel = [];
    toast('回合時間到', 'warn');
  }
  resetTimer();
  afterAction();
}

function toast(text: string, kind: 'info' | 'warn' | 'good' = 'info') {
  if (S !== null) S.toast = { text, kind };
}

// ============================================================== actions

/** Presentation units from a public view. */
const presOf = (units: readonly ViewUnit[]): PUnit[] =>
  units.map((u) => ({
    id: u.id,
    owner: u.owner,
    type: u.type,
    hp: u.hp,
    maxHp: u.maxHp,
    shield: u.shield,
    x: u.position.x,
    y: u.position.y,
  }));

/** Speed setting → animation mode (prefers-reduced-motion / 減少動態 force 簡化). */
function animMode(): AnimMode {
  if (settings.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    return 'simple';
  return settings.speed === 2 ? 'fast' : settings.speed === 0 ? 'simple' : 'normal';
}

/** Snapshot the presentation state BEFORE the engine changes anything. */
function markAnim() {
  if (S === null) return;
  const v = S.host.view(S.viewer);
  if (v.phase !== 'BATTLE' && v.phase !== 'FINISHED') {
    S.animFrom = null;
    return;
  }
  S.animFrom = {
    units: presOf(v.units),
    lk: getLoneKingCountdowns(v, RULES),
    seq: S.host.log(S.viewer).at(-1)?.seq ?? 0,
    castFrom: null,
  };
}

/** Lone-king moments are not events of their own: derived from the public countdown contract. */
function lkExtras(
  before: readonly LoneKingCountdown[],
  v: PlayerView,
  events: readonly PlayerEvent[],
): Extra[] {
  if (v.phase !== 'BATTLE' && v.phase !== 'FINISHED') return [];
  const out: Extra[] = [];
  for (const c of getLoneKingCountdowns(v, RULES)) {
    if (c.status !== 'COUNTING') continue;
    if (!before.some((b) => b.seat === c.seat && b.status === 'COUNTING'))
      out.push({ kind: 'LONE_KING_TRIGGER', seat: c.seat });
    else if (
      c.includesCurrentTurn &&
      c.remainingOwnTurns === 1 &&
      events.some((e) => e.type === 'TURN_STARTED' && e.seat === c.seat)
    )
      out.push({ kind: 'LONE_KING_FINAL', seat: c.seat });
  }
  return out;
}

/** Projected events since the snapshot → Animation Queue → Presentation State → formal view. */
async function playPending(): Promise<void> {
  if (S === null || S.animFrom === null) return;
  const s = S;
  const from = S.animFrom;
  s.animFrom = null;
  const events = s.host
    .log(s.viewer)
    .filter((e) => e.seq > from.seq)
    .map((e) => e.event);
  if (events.length === 0 || s.mask !== null) return;
  const v = s.host.view(s.viewer);
  const ctrl = new AbortController();
  s.anim = ctrl;
  render(true);
  const board = root.querySelector<HTMLElement>('[data-board]');
  if (board === null) {
    s.anim = null;
    render();
    return;
  }
  const stage = new Stage({
    board,
    hudRoot: root,
    viewer: s.viewer,
    units: new Map(from.units.map((u) => [u.id, { ...u }])),
    piece: (u) => pieceHTML(u, s.viewer),
    mode: animMode,
    signal: ctrl.signal,
    sideName: (seat) => sideName(seat, s.viewer, s.mode),
    castFrom: from.castFrom,
  });
  try {
    await stage.play(events, lkExtras(from.lk, v, events));
  } finally {
    stage.dispose();
    if (S === s) {
      s.anim = null;
      render();
    }
  }
}

function act(a: MatchAction): boolean {
  if (S === null) return false;
  if (S.host.kind === 'BATTLE') markAnim();
  if (S.animFrom !== null && (a.type === 'PLAY_CARD' || a.type === 'TACTICAL_CONVERSION')) {
    const el = root.querySelector<HTMLElement>(`.hand [data-card="${a.cardInstanceId}"]`);
    S.animFrom.castFrom = el?.getBoundingClientRect() ?? null;
  }
  const r = S.host.apply(a);
  previewCache.clear();
  if (!r.ok) {
    toast(`引擎拒絕：${r.message}`, 'warn');
    render();
    return false;
  }
  return true;
}

function afterAction() {
  if (S === null) return;
  previewCache.clear();
  const v = S.host.view(S.viewer);
  if (S.mode === 'hotseat') {
    if (v.phase === 'DEPLOYMENT' && v.own?.locked === true && S.viewer === 0 && !v.locked[1]) {
      S.mask = { to: 1, reason: 'deploy' };
    } else if (v.phase === 'BATTLE' && v.turn.activeSeat !== S.viewer && v.result === null) {
      S.mask = { to: v.turn.activeSeat, reason: 'turn' };
    }
  }
  if (v.phase === 'REVEAL' && !S.revealStarted) {
    S.revealStarted = true;
    window.setTimeout(() => {
      if (S === null) return;
      S.host.revealComplete();
      resetTimer();
      const b = S.host.view(S.viewer);
      if (b.phase === 'BATTLE') {
        if (S.mode === 'hotseat' && b.turn.activeSeat !== S.viewer)
          S.mask = { to: b.turn.activeSeat, reason: 'turn' };
        toast(
          b.turn.activeSeat === S.viewer || S.mode === 'hotseat'
            ? `${sideName(b.turn.activeSeat, S.viewer, S.mode)}先手：第 1 回合只有 1 AP`
            : '對手先手',
          'info',
        );
      }
      render();
      void maybeRunAi();
    }, RULES.deployment.revealSeconds * 1000);
  }
  render();
  void playPending().then(() => maybeRunAi());
}

function aiDeploy() {
  if (S === null || S.mode !== 'ai' || S.host.kind !== 'DEPLOYMENT') return;
  for (let i = 0; i < 40; i += 1) {
    const v = S.host.view(AI_SEAT);
    if (v.phase !== 'DEPLOYMENT' || v.own?.locked === true) break;
    const r = S.host.aiStep(AI_SEAT);
    if (!r.ok) break;
  }
  afterAction();
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

async function maybeRunAi() {
  if (S === null || S.aiBusy || S.anim !== null || S.mode === 'hotseat') return;
  const v = S.host.view(S.viewer);
  if (v.phase !== 'BATTLE' || v.result !== null || v.turn.activeSeat !== AI_SEAT) return;
  if (S.mode === 'view') return; // waits for ▶
  await runAiTurn();
}

async function runAiTurn() {
  if (S === null || S.aiBusy) return;
  const me = S;
  me.aiBusy = true;
  me.sel = { kind: 'none' };
  me.pendingAttack = null;
  render();
  for (let guard = 0; guard < 60; guard += 1) {
    const v = me.host.view(me.viewer);
    if (S !== me || v.phase !== 'BATTLE' || v.result !== null || v.turn.activeSeat !== AI_SEAT)
      break;
    me.aiThinking = true;
    render();
    await sleep(animMode() === 'simple' ? 0 : animMode() === 'fast' ? 220 : 520);
    markAnim();
    const r = me.host.aiStep(AI_SEAT);
    me.aiThinking = false;
    if (!r.ok) {
      toast(`AI 錯誤：${r.message}`, 'warn');
      break;
    }
    previewCache.clear();
    render();
    await playPending();
    await sleep(animMode() === 'simple' ? 60 : animMode() === 'fast' ? 120 : 220);
  }
  me.aiBusy = false;
  if (S === me) {
    const v = me.host.view(me.viewer);
    if (v.phase === 'BATTLE' && v.result === null && v.turn.activeSeat === me.viewer)
      toast('輪到你了', 'good');
    resetTimer();
    render();
  }
}

// ============================================================== render root

function render(force = false) {
  // While an animation plays, the DOM under the fx layer must stay put (input is locked anyway).
  if (S?.anim != null && !force) return;
  document.documentElement.classList.toggle('hc', settings.highContrast);
  document.documentElement.classList.toggle('lt', settings.largeText);
  document.documentElement.classList.toggle('rm', settings.reduceMotion);
  document.documentElement.classList.toggle('anim-simple', animMode() === 'simple');
  const r = route();
  let html: string;
  if (r === '/' || r === '') html = homeScreen();
  else if (r.startsWith('/setup')) html = setupScreen(r.endsWith('hotseat') ? 'hotseat' : 'ai');
  else if (r === '/play' || r.startsWith('/s/')) html = S === null ? homeScreen() : playScreen();
  else if (r.startsWith('/rules'))
    html = rulesScreen(r.includes('settings') ? 'settings' : 'rules');
  else if (r === '/design-system') html = designSystemScreen();
  else if (r === '/flow') html = flowScreen();
  else if (r === '/review') html = reviewScreen();
  else if (r === '/dev') html = devScreen();
  else if (r === '/animations') html = showcaseScreen();
  else html = homeScreen();
  const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.['focus'];
  root.innerHTML = html;
  if (focusKey !== undefined)
    root.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`)?.focus();
  if (S?.toast != null) {
    const t = S.toast;
    window.setTimeout(() => {
      if (S !== null && S.toast === t) {
        S.toast = null;
        root.querySelector('.toast')?.classList.add('out');
      }
    }, 3800);
  }
}

// ============================================================== screens: home / setup

const brandMark = (size = 'md') =>
  `<div class="${cls('brand', `brand-${size}`)}"><span class="brand-seal" aria-hidden="true">兵</span><span class="brand-text"><span class="brand-zh">紙上談兵</span><span class="brand-en">Paper Tactics</span></span></div>`;

const inkHills = `<svg class="ink-hills" viewBox="0 0 1440 320" preserveAspectRatio="none" aria-hidden="true"><path d="M0 250 C 160 170, 260 210, 380 150 S 600 120, 720 190 S 960 110, 1100 170 S 1320 140, 1440 200 V320 H0Z" fill="currentColor" opacity=".07"/><path d="M0 285 C 200 230, 320 260, 470 220 S 760 210, 880 250 S 1150 205, 1440 250 V320 H0Z" fill="currentColor" opacity=".1"/></svg>`;

function homeScreen(): string {
  return `<main class="home" aria-labelledby="home-title">
    ${inkHills}
    <div class="home-inner">
      <header class="home-head">
        <span class="home-seal" aria-hidden="true">兵</span>
        <h1 id="home-title" class="home-title">紙上談兵</h1>
        <p class="home-en">Paper Tactics</p>
        <p class="home-tag">一局 5~15 分鐘的回合制戰棋。秘密佈陣、同時亮陣，用有限的 AP 與手牌決勝。</p>
      </header>
      <nav class="home-menu" aria-label="主選單">
        <button type="button" class="menu-item primary" data-act="nav" data-to="/setup/ai" data-focus="home-ai">${icon('cpu', 22)}<span><b>單人對戰</b><small>玩家 vs AI</small></span></button>
        <button type="button" class="menu-item" data-act="nav" data-to="/setup/hotseat" data-focus="home-hs">${icon('users', 22)}<span><b>本機雙人</b><small>同一裝置輪流操作</small></span></button>
        <button type="button" class="menu-item" data-act="nav" data-to="/rules">${icon('book', 22)}<span><b>遊戲規則</b><small>兵種・卡牌・勝負</small></span></button>
        <button type="button" class="menu-item" data-act="nav" data-to="/rules/settings">${icon('gear', 22)}<span><b>設定</b><small>音效・動畫・無障礙</small></span></button>
        <div class="menu-locked" aria-label="尚未開放的模式">
          <span class="menu-item locked" aria-disabled="true">${icon('globe', 20)}<span><b>線上對戰</b><small>尚未開放</small></span>${icon('lock', 16)}</span>
          <span class="menu-item locked" aria-disabled="true">${icon('trophy', 20)}<span><b>積分排位</b><small>尚未開放</small></span>${icon('lock', 16)}</span>
        </div>
      </nav>
      <footer class="home-foot"><span>正式 Ruleset v1.3・原型預設 v1.4-playtest（真人測試）</span><span aria-hidden="true">・</span><span>設計版本 Gameplay UX V2.1</span><a href="#/review" class="link-subtle">原型導覽（設計審查）</a></footer>
    </div>
  </main>`;
}

function setupScreen(mode: 'ai' | 'hotseat'): string {
  return `<main class="page setup" aria-labelledby="setup-title">
    <header class="page-head">${btn('返回', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/' } })}${brandMark('sm')}</header>
    <section class="setup-card">
      <h1 id="setup-title" class="h-display">對局設定</h1>
      <div class="seg" role="radiogroup" aria-label="對戰模式">
        <button type="button" role="radio" aria-checked="${mode === 'ai'}" class="${cls('seg-item', mode === 'ai' && 'on')}" data-act="nav" data-to="/setup/ai">${icon('cpu')}<span>玩家 vs AI</span></button>
        <button type="button" role="radio" aria-checked="${mode === 'hotseat'}" class="${cls('seg-item', mode === 'hotseat' && 'on')}" data-act="nav" data-to="/setup/hotseat">${icon('users')}<span>本機雙人</span></button>
      </div>
      <dl class="setup-rows">
        <div><dt>規則版本</dt><dd><div class="opt-row" role="radiogroup" aria-label="規則版本">${(Object.keys(PROTO_RULESETS) as ProtoRulesetId[]).map((id) => `<button type="button" role="radio" aria-checked="${settings.ruleset === id}" class="${cls('opt', settings.ruleset === id && 'on')}" data-act="pref-ruleset" data-v="${id}"><b>${id}</b><small>${id === 'v1.4-playtest' ? '真人測試：騎兵基礎移動 1~2 格' : '正式規則（騎兵基礎 1 格）'}</small></button>`).join('')}</div>${settings.ruleset === 'v1.4-playtest' ? '<small class="muted block">v1.4-playtest 只在原型中，尚未經過平衡驗證，需同步至正式引擎後才能用於產品。</small>' : ''}</dd></div>
        ${
          mode === 'ai'
            ? `<div><dt>對手</dt><dd>標準 AI <span class="mono muted">BASELINE_1D1B</span></dd></div>
             <div><dt>AI 難度</dt><dd><span class="field-disabled" aria-disabled="true">尚未定義（預留）</span></dd></div>
             <div><dt>你的座位</dt><dd>Seat 0（畫面下方）・先後手於亮陣時隨機決定</dd></div>`
            : `<div><dt>玩家</dt><dd>玩家 1（Seat 0）・玩家 2（Seat 1）</dd></div>
             <div><dt>換手</dt><dd>佈陣與每次換手都會全螢幕遮蔽</dd></div>`
        }
        <div><dt>回合時間</dt><dd><div class="opt-row" role="radiogroup" aria-label="回合時間">${TURN_TIME_OPTIONS.map((t) => `<button type="button" role="radio" aria-checked="${settings.turnTime === t}" class="${cls('opt', 'opt-sm', settings.turnTime === t && 'on')}" data-act="pref-time" data-v="${t ?? 'none'}"><b>${t === null ? '∞ 不限時' : `${t} 秒`}</b>${t === DEFAULT_TURN_TIME ? '<small>預設</small>' : ''}</button>`).join('')}</div><small class="muted block">開始後不可更改。行動與棄牌共用同一回合時間；佈陣固定 60 秒。${settings.turnTime === null ? '不限時：不會回合超時，也不會因超時判負；回合、AP、孤王倒數、和局規則照常。' : ''}</small></dd></div>
        <div><dt>軍備</dt><dd>預算 20・最多 7 枚（含主帥）</dd></div>
      </dl>
      ${btn('開始對局', 'start', { kind: 'primary', size: 'lg', data: { mode }, ic: 'play' })}
    </section>
  </main>`;
}

// ============================================================== play dispatcher

function playScreen(): string {
  if (S === null) return '';
  if (S.mask !== null) return maskScreen();
  const v = S.host.view(S.viewer);
  if (v.phase === 'DEPLOYMENT') return deployScreen(v);
  if (v.phase === 'REVEAL') return revealScreen(v);
  return battleScreen();
}

function maskScreen(): string {
  if (S === null || S.mask === null) return '';
  const to = S.mask.to;
  const reason =
    S.mask.reason === 'deploy'
      ? '玩家 1 已鎖定佈陣。接下來由玩家 2 秘密佈陣。'
      : '換手：前一位玩家的手牌與操作已隱藏。';
  return `<main class="mask" aria-labelledby="mask-title">
    <div class="mask-inner">
      <span class="mask-seal" aria-hidden="true">${to + 1}</span>
      <p class="mask-kicker">${icon('eyeoff')} 畫面已遮蔽</p>
      <h1 id="mask-title" class="h-display">請將裝置交給 玩家 ${to + 1}</h1>
      <p class="mask-desc">${reason}<br>玩家 ${to === 0 ? 2 : 1} 請勿觀看。</p>
      ${btn(`我是玩家 ${to + 1}・開始${S.mask.reason === 'deploy' ? '佈陣' : '回合'}`, 'unmask', { kind: 'primary', size: 'lg', ic: 'eye' })}
      <p class="mask-note">${S.mask.reason === 'turn' ? '回合計時依正式規則進行（遮蔽期間原型暫停計時）。' : '佈陣 60 秒倒數在確認後開始。'}</p>
    </div>
  </main>`;
}

// ============================================================== deployment

function deployScreen(v: DeploymentView): string {
  if (S === null || v.own === null) return '';
  const own = v.own;
  const seat = own.seat;
  const legal = own.locked ? [] : S.host.legal(seat);
  const places = legal.filter(
    (a): a is Extract<MatchAction, { type: 'PLACE_UNIT' }> => a.type === 'PLACE_UNIT',
  );
  const pick = S.deployPick;
  const placeable = new Set<string>();
  const moveable = new Set<string>();
  if (pick?.kind === 'type')
    for (const a of places) if (a.unitType === pick.type) placeable.add(posKey(a.position));
  if (pick?.kind === 'unit')
    for (const a of legal)
      if (a.type === 'MOVE_DEPLOYED_UNIT' && a.unitId === pick.id) moveable.add(posKey(a.position));
  const canPlaceType = (t: UnitType) => places.some((a) => a.unitType === t);
  const canLock = legal.some((a) => a.type === 'LOCK_DEPLOYMENT');
  const canAuto = legal.some((a) => a.type === 'AUTO_COMPLETE_DEPLOYMENT');
  const opp: Seat = seat === 0 ? 1 : 0;
  const rows = RULES.deployment.rows[seat] as readonly number[];
  const kingRow = RULES.deployment.kingRow[seat];
  const hasKing = own.counts.KING > 0;
  const issues: string[] = [];
  if (!hasKing) issues.push('需要放置主帥（只能放在最後一排）');
  const unitAt = new Map(own.units.map((u) => [posKey(u.position), u]));
  const selUnit = pick?.kind === 'unit' ? own.units.find((u) => u.id === pick.id) : undefined;

  const cells: string[] = [];
  for (let row = 0; row < H; row += 1) {
    for (let col = 0; col < W; col += 1) {
      const p = fromScreen(col, row, seat);
      const k = posKey(p);
      const u = unitAt.get(k);
      const inZone = rows.includes(p.y);
      const enemyZone = (RULES.deployment.rows[opp] as readonly number[]).includes(p.y);
      const mark = placeable.has(k) || moveable.has(k);
      cells.push(`<button type="button" class="${cls('cell', (p.x + p.y) % 2 === 0 ? 'lt' : 'dk', inZone && 'zone-own', p.y === kingRow && 'king-row', enemyZone && 'zone-hidden', mark && 'can-place')}" data-act="dcell" data-x="${p.x}" data-y="${p.y}" aria-label="${cellName(p)}${u ? `，${UNIT_NAME[u.type]}` : ''}${mark ? '，可放置' : ''}">
        ${u ? pieceHTML(u, seat, { selected: pick?.kind === 'unit' && pick.id === u.id }) : ''}
        ${mark ? `<span class="m-place" aria-hidden="true"></span>` : ''}
      </button>`);
    }
  }
  const typeTile = (t: UnitType) => {
    const n = own.counts[t];
    const max = t === 'KING' ? 1 : (RULES.units[t].maxCount ?? 4);
    const cost = RULES.units[t].cost;
    const on = pick?.kind === 'type' && pick.type === t;
    const dis = own.locked || !canPlaceType(t);
    const why = own.locked
      ? '已鎖定'
      : n >= max
        ? '已達上限'
        : own.unitCount >= RULES.army.maxUnits
          ? '已達 7 枚'
          : cost > own.remainingBudget
            ? '點數不足'
            : t === 'KING'
              ? ''
              : '';
    return `<button type="button" class="${cls('unit-tile', on && 'on', dis && 'disabled')}" data-act="dpick" data-type="${t}" ${dis ? 'aria-disabled="true"' : ''} aria-pressed="${on}">
      <span class="piece own ${t === 'KING' ? 'king' : ''} sm"><span class="glyph">${UNIT_GLYPH[t]}</span></span>
      <span class="ut-text"><b>${UNIT_NAME[t]}</b><small>HP ${RULES.units[t].hp}・${cost} 點</small></span>
      <span class="ut-count"><b>${n}</b>/${max}</span>
      ${dis && why !== '' ? `<span class="ut-why">${why}</span>` : ''}
    </button>`;
  };
  const used = own.usedBudget;
  const budgetPct = (100 * used) / own.budget;
  const hint = own.locked
    ? '已鎖定：軍隊不可再修改。'
    : pick?.kind === 'type'
      ? `點擊棋盤上的空格放置${UNIT_NAME[pick.type]}（${pick.type === 'KING' ? '只能放在最後一排' : '己方兩排'}）。`
      : pick?.kind === 'unit'
        ? `點擊空格移動${selUnit ? UNIT_NAME[selUnit.type] : '棋子'}，或按「移除」退回點數。`
        : '先選兵種，再點擊棋盤上的合法格子。';
  const oppStatus = v.locked[opp]
    ? `<span class="status ok">${icon('check', 14)}對手已確認</span>`
    : `<span class="status wait"><i class="dot-pulse"></i>對手佈陣中</span>`;
  const presets = (['BALANCED', 'DEFENSIVE', 'CAVALRY_RUSH', 'ARCHER_PRESSURE'] as const)
    .map((id) => {
      const ok = legal.some((a) => a.type === 'APPLY_FORMATION_PRESET' && a.presetId === id);
      return `<button type="button" class="preset" data-act="dpreset" data-id="${id}" ${ok ? '' : 'disabled'}><b>${PRESET_NAME[id]}</b><small>${PRESET_DESC[id]}</small></button>`;
    })
    .join('');

  const panel = `<section class="deploy-panel" aria-label="軍備配置">
      <div class="budget">
        <div class="budget-row"><span class="label">軍備點數</span><span class="budget-num"><b>${own.remainingBudget}</b> 剩餘 / ${own.budget}</span></div>
        <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="${own.budget}" aria-valuenow="${used}" aria-label="已用 ${used} 點"><i style="width:${budgetPct}%"></i></div>
        <div class="budget-row small"><span>棋子 <b>${own.unitCount}</b> / ${RULES.army.maxUnits}</span><span>不必用完全部點數</span></div>
      </div>
      <div class="unit-tiles" role="group" aria-label="選擇兵種">${UNIT_TYPES.map(typeTile).join('')}</div>
      <details class="presets-box" open><summary>預設陣型</summary><div class="presets">${presets}</div></details>
      <div class="deploy-tools">
        ${btn('自動補足', 'dauto', { ic: 'check', disabled: !canAuto, size: 'sm' })}
        ${btn('清空', 'dclear', { ic: 'trash', disabled: own.locked || own.unitCount === 0, size: 'sm' })}
        ${btn('復原', 'noop', { ic: 'undo', disabled: true, size: 'sm', title: '待開發：Undo 尚未實作' })}
        ${pick?.kind === 'unit' ? btn('移除', 'dremove', { kind: 'danger', size: 'sm', ic: 'close' }) : ''}
      </div>
      <p class="todo-note">${icon('info', 14)} 復原（Undo）為待開發功能。</p>
    </section>`;

  return `<main class="deploy" aria-labelledby="deploy-title">
    <header class="topbar">
      ${btn('', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/' }, title: '離開對局' })}
      <h1 id="deploy-title" class="topbar-title">${S.mode === 'hotseat' ? `玩家 ${seat + 1}・` : ''}秘密佈陣</h1>
      <span class="topbar-meta">${oppStatus}</span>
      ${timerHTML('deploy')}
    </header>
    <div class="deploy-body">
      ${isMobile() ? '' : panel}
      <section class="deploy-board-wrap" aria-label="佈陣棋盤">
        <p class="hint" role="status">${hint}</p>
        <div class="board-frame">
          <div class="board deploy-board" style="--cols:${W}" role="grid" aria-label="7×7 棋盤">${cells.join('')}</div>
          <div class="hidden-zone-label" aria-hidden="true">${icon('eyeoff', 14)}敵方佈陣區・完全隱藏</div>
        </div>
        ${issues.length > 0 && !own.locked ? `<p class="issue">${icon('info', 14)}${issues.join('；')}</p>` : ''}
      </section>
      ${isMobile() ? panel : ''}
    </div>
    <footer class="deploy-foot">
      ${
        own.locked
          ? `<div class="locked-msg">${icon('lock')}<span><b>已鎖定</b>，等待${v.locked[opp] ? '亮陣' : '對手確認'}…</span></div>`
          : `<span class="foot-note">鎖定後無法修改；超時會自動補足並鎖定（不判負）。</span>${btn('確認鎖定', 'dlock', { kind: 'primary', size: 'lg', ic: 'lock', disabled: !canLock })}`
      }
    </footer>
    ${toastHTML()}
    ${dialogHTML()}
  </main>`;
}

// ============================================================== reveal

function revealScreen(v: RevealView): string {
  if (S === null) return '';
  const seat = S.viewer;
  const at = new Map(v.units.map((u) => [posKey(u.position), u]));
  const cells: string[] = [];
  for (let row = 0; row < H; row += 1)
    for (let col = 0; col < W; col += 1) {
      const p = fromScreen(col, row, seat);
      const u = at.get(posKey(p));
      const base = v.bases.findIndex((b) => b.x === p.x && b.y === p.y);
      cells.push(
        `<div class="${cls('cell', (p.x + p.y) % 2 === 0 ? 'lt' : 'dk', base >= 0 && 'base', base >= 0 && (base === seat ? 'base-own' : 'base-enemy'))}">${base >= 0 ? `<span class="base-tag">${base === seat ? '本陣' : '敵營'}</span>` : ''}${u ? `<span class="rv ${u.owner === seat ? 'rv-own' : 'rv-enemy'}" style="--i:${(u.owner === seat ? 0 : 8) + ((row * W + col) % 8)}">${pieceHTML(u, seat)}</span>` : ''}</div>`,
      );
    }
  const army = (s: Seat) =>
    UNIT_TYPES.map(
      (t) =>
        `<span class="army-chip"><span class="glyph-sm ${s === seat ? 'own' : 'enemy'}">${UNIT_GLYPH[t]}</span>${v.armies[s][t]}</span>`,
    ).join('');
  const first = v.firstSeat;
  return `<main class="reveal" aria-labelledby="reveal-title">
    <header class="topbar"><h1 id="reveal-title" class="topbar-title">同時亮陣</h1><span class="topbar-meta">雙方已確認・軍隊不可再修改</span></header>
    <div class="reveal-body">
      <div class="reveal-side enemy"><b>${sideName(seat === 0 ? 1 : 0, seat, S.mode)}</b>${army(seat === 0 ? 1 : 0)}</div>
      <div class="board-frame solo reveal-board"><div class="board" style="--cols:${W}">${cells.join('')}</div></div>
      <div class="reveal-side own"><b>${sideName(seat, seat, S.mode)}</b>${army(seat)}</div>
      <div class="reveal-first" role="status"><span class="seal-big ${first === seat ? 'own' : 'enemy'}">${first === seat && S.mode !== 'hotseat' ? '先' : '後'}</span><div><b>${S.mode === 'hotseat' ? `玩家 ${first + 1} 先手` : first === seat ? '你先手' : '對手先手'}</b><small>先後手只依隨機種子決定。先手第 1 回合只有 1 AP。</small></div></div>
      <div class="reveal-bar" aria-hidden="true"><i style="animation-duration:${RULES.deployment.revealSeconds}s"></i></div>
      <p class="muted center">本陣 = 亮陣時主帥所在格，之後永久固定。3 秒後開戰。</p>
    </div>
  </main>`;
}

// ============================================================== battle

function battleScreen(): string {
  const c = ctx();
  if (S === null || c === null) return '';
  const mobile = isMobile();
  const opp: Seat = S.viewer === 0 ? 1 : 0;
  const top = topBar(c);
  const board = boardHTML(c);
  const banners = loneKingBanners(c);
  const hand = handHTML(c);
  const decl = declarationPanel(c);
  const unitPanel = unitDetailPanel(c);
  const turnPanel = turnPanelHTML(c);
  const log = logHTML(c, mobile ? 30 : 14);
  const aiBar = aiStatus(c);
  const result = c.finished ? resultOverlay(c) : '';
  const discard = c.discardPhase ? discardPanel(c) : '';

  if (mobile) {
    // V2.1 F04: the card prompt lives in the status line and the buttons in the fixed action bar,
    // so selecting a card never pushes the board or squeezes the hand. Choices float over the hand.
    const isTray = decl.includes('class="panel decl tray"');
    const floating = decl !== '' && !isTray;
    return `<main class="${cls('battle m', (discard !== '' || S.pendingAttack !== null) && 'has-decl', S.anim !== null && 'is-animating')}" aria-label="對戰" aria-busy="${S.anim !== null}">
      ${top}
      ${sideStrip(c, opp, true)}
      ${banners}
      ${aiBar}
      <div class="board-col">${board}${animChip()}</div>
      <div class="m-status">${turnPanel}</div>
      ${floating ? `<div class="m-pop">${decl}</div>` : ''}
      ${discard !== '' ? `<div class="m-decl">${discard}</div>` : ''}
      ${S.pendingAttack !== null && decl === '' ? `<div class="m-decl">${attackConfirm(c)}</div>` : ''}
      ${hand}
      ${actionBar(c)}
      ${sheetHTML(c, unitPanel, log)}
      ${toastHTML()}
      ${dialogHTML()}
      ${result}
    </main>`;
  }
  const bh =
    c.countdowns.filter((x) => x.status === 'COUNTING').length * 62 + (aiBar !== '' ? 48 : 0);
  return `<main class="${cls('battle d', S.anim !== null && 'is-animating')}" aria-label="對戰" aria-busy="${S.anim !== null}" style="--bh:${bh}px">
    ${top}
    <aside class="col-left" aria-label="雙方資訊">
      ${sideStrip(c, opp, false)}
      <div class="match-info">${matchInfo(c)}</div>
      ${sideStrip(c, S.viewer, false)}
    </aside>
    <section class="col-center">
      ${banners}
      ${aiBar}
      <div class="board-col">${board}${animChip()}</div>
    </section>
    <aside class="col-right" aria-label="回合與操作">
      ${turnPanel}
      ${discard !== '' ? discard : decl !== '' ? decl : S.pendingAttack !== null ? attackConfirm(c) : unitPanel}
      <section class="panel log-panel"><h2 class="panel-title">${icon('log', 16)}戰鬥紀錄</h2>${log}</section>
    </aside>
    <footer class="hand-row">${hand}${actionBar(c)}</footer>
    ${sheetHTML(c, unitPanel, log)}
    ${toastHTML()}
    ${dialogHTML()}
    ${result}
  </main>`;
}

function animChip(): string {
  if (S === null || S.anim === null) return '';
  return `<div class="anim-chip" role="status" aria-live="polite"><span class="anim-dot"></span>動畫播放中・輸入暫停<span class="speed">${(['normal', 'fast', 'simple'] as const).map((m, i) => `<button type="button" class="${cls('chip', animMode() === m && 'on')}" data-act="speed" data-n="${[1, 2, 0][i]}">${['正常', '快速', '簡化'][i]}</button>`).join('')}</span><button type="button" class="chip skip" data-act="anim-skip">略過 ⏭</button></div>`;
}

function topBar(c: Ctx): string {
  if (S === null) return '';
  const v = c.v;
  const active = v.turn.activeSeat;
  const turnText = `第 <b>${v.turn.turnNumber}</b> / ${RULES.draw.totalTurnLimit} 回合`;
  return `<header class="topbar">
    ${btn('', 'menu', { kind: 'ghost', ic: 'menu', title: '選單' })}
    <span class="topbar-brand">${brandMark('sm')}</span>
    <span class="turn-chip ${active === S.viewer ? 'own' : 'enemy'}" role="status"><i class="side-dot"></i>${c.finished ? '對局結束' : `${sideName(active, S.viewer, S.mode)}的回合`}</span>
    <span class="topbar-turn" title="全域回合數（雙方合計）">${turnText}<small>雙方合計</small></span>
    <span class="topbar-np" title="無進展：連續沒有 HP 損失的回合數，達 ${RULES.draw.noProgressTurnLimit} 和局">無進展 ${v.noProgressTurnCount}/${RULES.draw.noProgressTurnLimit}</span>
    ${c.finished ? '' : timerHTML('turn')}
    ${S.scenario !== null ? `<a class="scenario-tag" href="#/review" title="原型情境：${esc(S.scenario.title)}">情境・${esc(S.scenario.title)}</a>` : ''}
    ${c.finished ? '' : btn('投降', 'surrender', { kind: 'ghost', ic: 'flag', size: 'sm', cls: 'surrender-btn' })}
  </header>`;
}

function sideStrip(c: Ctx, seat: Seat, compact: boolean): string {
  if (S === null) return '';
  const pub = c.v.seats[seat];
  const own = seat === S.viewer;
  const alive = c.v.units.filter((u) => u.owner === seat);
  const counts = UNIT_TYPES.map((t) => [t, alive.filter((u) => u.type === t).length] as const);
  const lk = c.countdowns.find((x) => x.seat === seat);
  const pile = pub.discardPile;
  return `<section class="${cls('side', own ? 'own' : 'enemy', compact && 'compact')}" aria-label="${sideName(seat, S.viewer, S.mode)}">
    <div class="side-head"><i class="side-mark" aria-hidden="true"></i><b>${sideName(seat, S.viewer, S.mode).replace('（AI）', '<span class="zh-ai">（AI）</span>')}</b>${c.v.turn.activeSeat === seat && !c.finished ? '<span class="badge badge-turn">行動中</span>' : ''}${lk && lk.status === 'COUNTING' ? `<span class="badge badge-lone">${icon('hourglass', 12)}孤王 ${lk.remainingOwnTurns}</span>` : ''}</div>
    <div class="side-army" aria-label="存活兵力">${counts.map(([t, n]) => `<span class="army-chip ${n === 0 ? 'zero' : ''}"><span class="glyph-sm ${own ? 'own' : 'enemy'}">${UNIT_GLYPH[t]}</span>${n}</span>`).join('')}</div>
    <div class="side-cards">
      <span title="手牌數" aria-label="手牌 ${pub.handCount}" ${own ? '' : `data-hud="hand-${seat}"`}>${icon('cards', 15)}<span class="lbl">手牌</span> <b>${pub.handCount}</b></span>
      <span title="牌庫數" aria-label="牌庫 ${pub.deckCount}" data-hud="deck-${seat}">${icon('deck', 15)}<span class="lbl">牌庫</span> <b>${pub.deckCount}</b></span>
      <button type="button" class="pile-btn" data-act="piles" title="公開棄牌堆" aria-label="公開棄牌堆 ${pile.length} 張" data-hud="pile-${seat}">${icon('trash', 15)}<span class="lbl">棄牌</span> <b>${pile.length}</b></button>
    </div>
    ${
      !compact && pile.length > 0
        ? `<div class="pile-strip" aria-label="棄牌堆（公開）">${pile
            .slice(-6)
            .map((d) => `<span class="mini-card">${CARDS[d].name}</span>`)
            .join('')}${pile.length > 6 ? `<span class="muted">…</span>` : ''}</div>`
        : ''
    }
  </section>`;
}

function matchInfo(c: Ctx): string {
  if (S === null) return '';
  return `<dl class="kv">
    <div><dt>規則</dt><dd>${RULES.version}${RULES.version === 'v1.4-playtest' ? '（真人測試）' : ''}</dd></div>
    <div><dt>模式</dt><dd>${S.mode === 'hotseat' ? '本機雙人' : '玩家 vs AI'}</dd></div>
    <div><dt>先手</dt><dd>${sideName(c.v.firstSeat, S.viewer, S.mode)}</dd></div>
    <div><dt>本陣</dt><dd>己方 ${cellName(c.v.bases[S.viewer])}・敵方 ${cellName(c.v.bases[S.viewer === 0 ? 1 : 0])}</dd></div>
  </dl>`;
}

function turnPanelHTML(c: Ctx): string {
  if (S === null) return '';
  const v = c.v;
  const maxAp =
    v.turn.turnNumber === 1 ? RULES.turn.firstTurnActionPoints : RULES.turn.actionPoints;
  const mine = v.turn.activeSeat === S.viewer;
  const phase = c.finished ? '已結束' : v.turn.phase === 'DISCARD' ? '棄牌' : '行動';
  return `<section class="panel turn-panel" aria-label="回合狀態">
    <div class="tp-row">
      <span class="tp-side ${mine ? 'own' : 'enemy'}">${mine ? '你的回合' : `${sideName(v.turn.activeSeat, S.viewer, S.mode)}行動中`}<small>${phase}階段</small></span>
      <span data-hud="ap">${apHTML(v.turn.actionPoints, maxAp)}</span>
    </div>
    <div class="tp-row small">
      ${c.finished ? '' : `<span data-hud="conv-${v.turn.activeSeat}" class="${cls('conv', (v.turn.tacticalConversionUsed || v.turn.phase === 'DISCARD') && 'used')}">${icon('swap', 14)}戰術轉換 ${v.turn.tacticalConversionUsed ? '本回合已使用' : v.turn.phase === 'DISCARD' ? '棄牌階段不可用' : '可用 1 次'}</span>`}
      ${v.turn.turnNumber === 1 ? '<span class="note">先手第 1 回合只有 1 AP</span>' : ''}
      ${mine && v.turn.actionPoints === 0 && v.turn.phase === 'ACTION' && !c.finished ? '<span class="note">AP 0 不會自動結束回合</span>' : ''}
    </div>
    ${hintText(c) !== '' ? `<p class="${cls('hint', S.sel.kind === 'card' && 'hint-card')}" role="status">${hintText(c)}</p>` : ''}
  </section>`;
}

function hintText(c: Ctx): string {
  if (S === null) return '';
  if (c.finished) return '對局已結束。';
  if (!c.myTurn)
    return S.mode === 'view' && c.v.turn.activeSeat === AI_SEAT
      ? '對手（AI）的回合。按「▶ 讓 AI 行動」播放。'
      : '對手回合中：你只能查看棋子與卡牌，無法操作。';
  if (c.discardPhase) return '棄牌階段：選擇要棄掉的牌。不可移動、攻擊、出牌或戰術轉換。';
  const sel = S.sel;
  if (sel.kind === 'card') return isMobile() ? cardPrompt(c) : '';
  if (sel.kind === 'unit') {
    const u = c.units.get(sel.id);
    if (u === undefined) return '';
    if (u.owner !== S.viewer) return '敵方棋子：可查看資訊。';
    const o = unitOptions(c, u.id);
    if (o.moves.length + o.attacks.length === 0)
      return unitBlockReason(c, u).join('；') || '這枚棋子目前沒有可執行的基本動作。';
    return o.attacks.length > 0 ? '選擇移動位置或指定攻擊目標（1 AP）' : '選擇移動位置（1 AP）';
  }
  if (c.v.turn.actionPoints === 0) {
    const conv = c.legal.some((a) => a.type === 'TACTICAL_CONVERSION');
    return conv ? 'AP 已用完。仍可使用 0 AP 的戰術轉換，或結束回合。' : 'AP 已用完：可以結束回合。';
  }
  return '選擇己方棋子或手牌開始行動。';
}

// ---------------------------------------------------------------- board

function boardHTML(c: Ctx): string {
  if (S === null) return '';
  const viewer = S.viewer;
  const v = c.v;
  type Mark = {
    move?: boolean;
    attack?: boolean;
    win?: boolean;
    zoc?: boolean;
    pick?: number;
    next?: boolean;
    capture?: boolean;
    /** Engine-preview damage tag on an attack target (−2 / 擊殺 / 盾). */
    dmg?: string;
    /** Attack direction line: screen offset (in cells) from the target back to the attacker. */
    aim?: { dx: number; dy: number };
    /** Small chips next to the damage: 剋 +1 (counter), 盾 n (shield on the target). */
    tags?: string[];
  };
  const targetTags = (attacker: ViewUnit | undefined, t: ViewUnit): string[] => {
    const out: string[] = [];
    if (attacker !== undefined && (RULES.counters[attacker.type]?.[t.type] ?? 0) > 0)
      out.push('剋+1');
    if (t.shield > 0) out.push(`盾${t.shield}`);
    return out;
  };
  const dmgTag = (p: Preview | null, targetId: string): string | undefined => {
    const dd = p?.deltas.find((x) => x.unitId === targetId);
    if (dd === undefined) return undefined;
    if (dd.killed) return '擊殺';
    if (dd.hpAfter < dd.hpBefore) return `−${dd.hpBefore - dd.hpAfter}`;
    if (dd.shieldAfter < dd.shieldBefore) return '盾擋';
    return undefined;
  };
  const aimFrom = (from: Position, to: Position) => ({
    dx: from.x - to.x,
    dy: viewer === 0 ? to.y - from.y : from.y - to.y,
  });
  const marks = new Map<string, Mark>();
  const mark = (k: string, m: Mark) => marks.set(k, { ...(marks.get(k) ?? {}), ...m });
  let selectedId: string | null = null;
  let zocFor = false;

  if (S.sel.kind === 'unit') {
    selectedId = S.sel.id;
    const u = c.units.get(S.sel.id);
    if (u !== undefined && u.owner === viewer && c.actionPhase) {
      const o = unitOptions(c, u.id);
      for (const a of o.moves) {
        const p = preview(a);
        mark(posKey(a.destination), {
          move: true,
          win: isWinFor(p, viewer),
          capture: p?.result?.reason === 'BASE_CAPTURED',
        });
      }
      for (const a of o.attacks) {
        const t = c.units.get(a.targetId);
        if (t === undefined) continue;
        const p = preview(a);
        mark(posKey(t.position), {
          attack: true,
          win: isWinFor(p, viewer),
          dmg: dmgTag(p, t.id),
          aim: aimFrom(u.position, t.position),
          tags: targetTags(u, t),
        });
      }
      zocFor = u.type === 'CAVALRY';
    }
  }
  if (S.sel.kind === 'card' && S.sel.use !== null && S.sel.use !== 'CONVERT' && c.actionPhase) {
    const card = v.own?.hand.find((x) => x.id === (S?.sel.kind === 'card' ? S.sel.id : ''));
    if (card !== undefined) {
      const cands = candsOf(c, card.id, S.sel.use);
      const d = declaration(cands, S.sel.picks);
      const picks = S.sel.picks;
      const tk = cands.length > 0 ? tokens(cands[0] as never) : [];
      void tk;
      picks.forEach((p, i) => {
        const k = c.units.has(p) ? posKey((c.units.get(p) as ViewUnit).position) : p;
        mark(k, { pick: i + 1 });
      });
      for (const n of d.next) {
        const k =
          n.k === 'cell'
            ? n.v
            : c.units.has(n.v)
              ? posKey((c.units.get(n.v) as ViewUnit).position)
              : '';
        if (k === '') continue;
        const full = declaration(cands, [...picks, n.v]).complete;
        const fp = full !== null ? preview(full) : null;
        const win = full !== null && isWinFor(fp, viewer);
        const last = picks.at(-1);
        const origin =
          last === undefined
            ? null
            : c.units.has(last)
              ? (c.units.get(last) as ViewUnit).position
              : parseKey(last);
        const tu = n.k === 'target' ? c.units.get(n.v) : undefined;
        const attackerId = [...picks].reverse().find((x) => c.units.get(x)?.owner === viewer);
        mark(
          k,
          n.k === 'cell'
            ? { move: true, win, capture: win && isEnemyBase(c, parseKey(n.v)) }
            : n.k === 'target'
              ? {
                  attack: true,
                  win,
                  dmg: fp !== null ? dmgTag(fp, n.v) : undefined,
                  aim:
                    origin !== null && tu !== undefined ? aimFrom(origin, tu.position) : undefined,
                  tags:
                    tu !== undefined
                      ? targetTags(
                          attackerId !== undefined ? c.units.get(attackerId) : undefined,
                          tu,
                        )
                      : undefined,
                }
              : { next: true },
        );
      }
      if (
        card.definitionId === 'GALLOP' ||
        card.definitionId === 'CAVALRY_CHARGE' ||
        card.definitionId === 'MOBILIZE' ||
        S.sel.use === 'GENERIC'
      )
        zocFor = true;
    }
  }
  const zoc = new Set<string>();
  if (zocFor) {
    for (const e of v.units.filter((x) => x.owner !== viewer && x.type === 'INFANTRY')) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const p = { x: e.position.x + dx, y: e.position.y + dy };
        if (p.x >= 0 && p.x < W && p.y >= 0 && p.y < H) zoc.add(posKey(p));
      }
    }
  }
  const pending = S.pendingAttack;
  const cells: string[] = [];
  for (let row = 0; row < H; row += 1) {
    for (let col = 0; col < W; col += 1) {
      const p = fromScreen(col, row, viewer);
      const k = posKey(p);
      const u = c.at.get(k);
      const m = marks.get(k) ?? {};
      const base = v.bases.findIndex((b) => b.x === p.x && b.y === p.y);
      const z = zoc.has(k);
      const isPend = pending !== null && u?.id === pending.targetId;
      const label = [
        cellName(p),
        u
          ? `${shortSide(u.owner, viewer)}${UNIT_NAME[u.type]} HP ${u.hp}/${u.maxHp}${u.shield > 0 ? ` 護盾 ${u.shield}` : ''}`
          : '空格',
        base >= 0 ? (base === viewer ? '己方本陣' : '敵方本陣') : '',
        m.move ? '可移動' : '',
        m.attack ? `可攻擊${m.dmg !== undefined ? `（預覽 ${m.dmg}）` : ''}` : '',
        m.win ? '立即勝利' : '',
        z ? '阻擊格（騎兵進入即停）' : '',
      ]
        .filter(Boolean)
        .join('，');
      cells.push(`<button type="button" class="${cls('cell', (p.x + p.y) % 2 === 0 ? 'lt' : 'dk', base >= 0 && 'base', base >= 0 && (base === viewer ? 'base-own' : 'base-enemy'), z && 'zoc', m.move && 'is-move', m.attack && 'is-attack', m.win && 'is-win', m.next && 'is-next', isPend && 'is-pending')}" data-act="cell" data-x="${p.x}" data-y="${p.y}" aria-label="${esc(label)}" data-focus="c${p.x}${p.y}">
        ${base >= 0 ? `<span class="base-tag">${icon('gate', 12)}${base === viewer ? '本陣' : '敵營'}</span>` : ''}
        ${u ? pieceHTML(u, viewer, { moved: v.turn.activeSeat === u.owner && v.turn.movedUnitIds.includes(u.id), attacked: v.turn.activeSeat === u.owner && v.turn.attackedUnitIds.includes(u.id), selected: selectedId === u.id || (S.sel.kind === 'unit' && false) }) : ''}
        ${m.move ? '<span class="m-move" aria-hidden="true"></span>' : ''}
        ${m.attack ? '<span class="m-attack" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' : ''}
        ${m.next ? '<span class="m-next" aria-hidden="true"></span>' : ''}
        ${m.aim !== undefined && (m.aim.dx !== 0 || m.aim.dy !== 0) ? `<span class="m-aim" aria-hidden="true" style="--len:${Math.hypot(m.aim.dx, m.aim.dy).toFixed(3)};--ang:${((Math.atan2(m.aim.dy, m.aim.dx) * 180) / Math.PI).toFixed(1)}deg"></span>` : ''}
        ${m.dmg !== undefined || (m.tags?.length ?? 0) > 0 ? `<span class="m-est" aria-hidden="true">${m.dmg !== undefined ? `<b class="${cls('m-dmg', m.dmg === '擊殺' && 'kill')}">${m.dmg}</b>` : ''}${(m.tags ?? []).map((x) => `<i class="${x.startsWith('剋') ? 'ctr' : 'sh'}">${x}</i>`).join('')}</span>` : ''}
        ${m.win ? `<span class="m-win" aria-hidden="true">${icon('star', 11)}${m.capture ? '陷' : '勝'}</span>` : ''}
        ${m.pick !== undefined ? `<span class="m-pick" aria-hidden="true">${m.pick}</span>` : ''}
      </button>`);
    }
  }
  const files = Array.from({ length: W }, (_, i) => `<span>${COLS[i]}</span>`).join('');
  const ranks = Array.from(
    { length: H },
    (_, r) => `<span>${fromScreen(0, r, viewer).y + 1}</span>`,
  ).join('');
  return `<div class="board-frame">
    <div class="ranks" aria-hidden="true">${ranks}</div>
    <div class="board" style="--cols:${W}" role="grid" aria-label="戰場 7×7，己方在下方" data-board>${cells.join('')}</div>
    <div class="files" aria-hidden="true">${files}</div>
  </div>`;
}

const isEnemyBase = (c: Ctx, p: Position) => {
  if (S === null) return false;
  const b = c.v.bases[S.viewer === 0 ? 1 : 0];
  return b.x === p.x && b.y === p.y;
};

// ---------------------------------------------------------------- lone king (getLoneKingCountdowns contract)

function loneKingBanners(c: Ctx): string {
  if (S === null) return '';
  const items = c.countdowns.filter((x) => x.status === 'COUNTING');
  if (items.length === 0) return '';
  return `<div class="lk-wrap" role="status" aria-live="polite">${items
    .map((x) => {
      const me = x.seat === S!.viewer;
      const who = S!.mode === 'hotseat' ? `玩家 ${x.seat + 1}` : me ? '你' : '對手';
      if (x.turnLimitFirst) {
        return `<div class="lk lk-limit"><span class="lk-seal">孤</span><div class="lk-body"><b>${who}只剩主帥・回合上限將先到</b><small>截止回合（第 ${x.deadlineTurn} 回合）晚於上限：第 ${RULES.draw.totalTurnLimit} 回合結束時和局（若之前未分勝負）。上限前${who}還有 ${x.ownTurnsBeforeTurnLimit} 個回合。</small></div><span class="lk-num">${x.ownTurnsBeforeTurnLimit}<small>回合</small></span></div>`;
      }
      const final = x.isFinalOwnTurn;
      const enemyFinal = !me && x.remainingOwnTurns === 1;
      const title = final
        ? `最後一回合：本回合結束時若未斬首或攻陷本陣即判負`
        : me
          ? `你只剩主帥：還有 ${x.remainingOwnTurns} 個己方回合${x.includesCurrentTurn ? '（含本回合）' : ''}`
          : `對手只剩主帥：再撐 ${x.remainingOwnTurns} 個對手回合即獲勝${enemyFinal && c.v.turn.activeSeat === x.seat ? '（對手最後一回合）' : ''}`;
      const sub = me
        ? `斬首敵方主帥或攻陷敵方本陣仍可獲勝・第 ${x.deadlineTurn} 回合結束時判負（全域回合）`
        : `對手主帥仍可反擊（斬首 / 攻陷本陣）・對手於第 ${x.deadlineTurn} 回合結束時判負`;
      return `<div class="${cls('lk', me ? 'lk-own' : 'lk-enemy', final && 'lk-final')}"><span class="lk-seal">孤</span><div class="lk-body"><b>${title}</b><small>${sub}</small></div><span class="lk-num" aria-label="剩餘 ${x.remainingOwnTurns} 個${me ? '己方' : '對手'}回合">${x.remainingOwnTurns}<small>${me ? '己方' : '對手'}回合</small></span></div>`;
    })
    .join('')}</div>`;
}

// ---------------------------------------------------------------- hand & cards

function cardReason(c: Ctx, card: CardInstance): string {
  const t = CARDS[card.definitionId];
  if (c.finished) return '對局已結束';
  if (!c.myTurn) return '對手回合';
  if (c.discardPhase) return '棄牌階段';
  if (c.v.turn.actionPoints < t.ap) {
    const conv = c.legal.some(
      (a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === card.id,
    );
    return conv ? '' : `AP 不足（需 ${t.ap}）`;
  }
  return '沒有合法目標';
}

function cardUsable(c: Ctx, id: string) {
  return c.legal.some(
    (a) => (a.type === 'PLAY_CARD' || a.type === 'TACTICAL_CONVERSION') && a.cardInstanceId === id,
  );
}

/** Candidate legal actions for the current card selection (ANY = union of both modes). */
function candsOf(c: Ctx, id: string, use: CardUse): PlayCardAction[] {
  if (use === 'ANY') return allCardCandidates(c.legal, id);
  if (use === 'CONVERT') return [];
  return cardCandidates(c.legal, id, use);
}
const isConversionCard = (def: CardId) => CARDS[def].second?.label === '戰術轉換';
const canConvert = (c: Ctx, id: string) =>
  c.legal.some((a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === id);
const apOf = (a: PlayCardAction, def: CardId) =>
  a.mode === 'GENERIC' ? (CARDS[def].second?.ap ?? CARDS[def].ap) : CARDS[def].ap;
const modeLabel = (mode: string, def: CardId) =>
  mode === 'GENERIC' ? (CARDS[def].second?.label ?? '通用') : '專屬效果';

/**
 * Several legal actions match the same picks (EXCLUSIVE and GENERIC). Same AP and identical
 * engine preview → it is the same effect: submit EXCLUSIVE. Otherwise the player must choose
 * (small in-place chooser) — never auto-pick an effect the player did not specify (V2 §5).
 */
function finishCard(list: readonly PlayCardAction[], def: CardId) {
  if (S === null || list.length === 0) return;
  const sig = (a: PlayCardAction) => `${apOf(a, def)}|${JSON.stringify(preview(a))}`;
  const first = list[0] as PlayCardAction;
  const same = list.every((a) => sig(a) === sig(first));
  if (list.length === 1 || same) {
    const pick = list.find((a) => a.mode === 'EXCLUSIVE') ?? first;
    submitCard(pick);
    return;
  }
  S.modePick = [...list];
  render();
}
function submitCard(a: PlayCardAction) {
  if (S === null || S.anim !== null) return; // input locked → no duplicate submit
  if (act(a)) {
    S.sel = { kind: 'none' };
    S.modePick = null;
    S.cancelArmed = false;
    afterAction();
  }
}
/** After every pick: auto-submit when the declaration is complete and nothing more can be added. */
function advanceCard() {
  if (S === null || S.sel.kind !== 'card') return;
  const c = ctx();
  if (c === null) return;
  const sel = S.sel;
  const card = c.v.own?.hand.find((x) => x.id === sel.id);
  if (card === undefined || sel.use === null || sel.use === 'CONVERT') return;
  const d = declaration(candsOf(c, sel.id, sel.use), sel.picks);
  if (d.next.length === 0 && d.completes.length > 0) {
    finishCard(d.completes, card.definitionId);
    return;
  }
  render();
}

function handHTML(c: Ctx): string {
  if (S === null) return '';
  const hand = c.v.own?.hand ?? [];
  const sel = S.sel;
  const discard = c.discardPhase;
  const need = discard ? hand.length - RULES.turn.handLimit : 0;
  const auto = new Set(hand.slice(0, need).map((x) => x.id));
  const items = hand
    .map((card) => {
      const usable = cardUsable(c, card.id);
      const selected = discard
        ? S!.discardSel.includes(card.id)
        : sel.kind === 'card' && sel.id === card.id;
      const reason = usable ? '' : cardReason(c, card);
      const playable = !discard && c.actionPhase && usable;
      return `<li class="${playable ? 'playable' : ''}">${cardFace(card.definitionId, {
        id: card.id,
        act: discard ? 'dpick-card' : 'card',
        disabled: !discard && !usable && c.myTurn,
        reason: c.myTurn ? reason : undefined,
        selected,
        fresh: S!.fresh === card.id,
        discard: discard && selected,
        mark: discard && auto.has(card.id) ? '超時將棄' : undefined,
      })}${!discard && c.myTurn && isConversionCard(card.definitionId) ? `<button type="button" class="${cls('card-conv', !canConvert(c, card.id) && 'off')}" data-act="quick-convert" data-card="${card.id}" ${canConvert(c, card.id) ? '' : 'disabled'} title="${canConvert(c, card.id) ? '戰術轉換：0 AP，抽 1 張替換此卡（AP 為 0 也可用）' : c.v.turn.tacticalConversionUsed ? '本回合已使用戰術轉換' : '目前不可戰術轉換'}" aria-label="${CARDS[card.definitionId].name} 戰術轉換 0 AP">⇄<b>0 AP</b></button>` : ''}<button type="button" class="card-info" data-act="card-info" data-card="${card.id}" aria-label="${CARDS[card.definitionId].name} 詳細效果">${icon('info', 14)}</button></li>`;
    })
    .join('');
  return `<section class="hand ${c.myTurn ? '' : 'locked'}" aria-label="手牌 ${hand.length} 張">
    <div class="hand-head"><b>手牌</b><span>${hand.length} / 上限 ${RULES.turn.handLimit}（回合結束時）</span>${!c.myTurn && !c.finished ? `<span class="lock-tag">${icon('lock', 12)}對手回合</span>` : ''}</div>
    <ul class="hand-list" data-hud="hand-${S.viewer}">${items}</ul>
  </section>`;
}

function modeChooser(c: Ctx, card: CardInstance): string {
  const t = CARDS[card.definitionId];
  const ex = cardCandidates(c.legal, card.id, 'EXCLUSIVE').length > 0;
  const second = t.second;
  const isConv = second?.label === '戰術轉換';
  const sec =
    second === null
      ? false
      : isConv
        ? c.legal.some((a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === card.id)
        : cardCandidates(c.legal, card.id, 'GENERIC').length > 0;
  const exWhy = ex
    ? ''
    : c.v.turn.actionPoints < t.ap
      ? `AP 不足（需 ${t.ap}）`
      : `沒有可用的${t.units}或目標`;
  const secWhy = sec
    ? ''
    : isConv
      ? c.v.turn.tacticalConversionUsed
        ? '本回合已使用戰術轉換'
        : '牌庫與棄牌堆皆空'
      : c.v.turn.actionPoints < (second?.ap ?? 1)
        ? `AP 不足（需 ${second?.ap}）`
        : '沒有合法目標';
  const opt = (use: CardUse, title: string, ap: number, text: string, ok: boolean, why: string) =>
    `<button type="button" class="${cls('mode-opt', ap === 0 && 'zero', !ok && 'disabled')}" data-act="use" data-use="${use}" ${ok ? '' : 'aria-disabled="true"'}>
      <span class="mode-ap">${ap}<small>AP</small></span><span class="mode-text"><b>${title}</b><small>${text}</small>${!ok ? `<em>${why}</em>` : ''}</span></button>`;
  return `<section class="panel decl" aria-label="選擇用法">
    <div class="decl-head"><span class="decl-card">${t.name}</span><span class="badge">${t.type}卡</span>${btn('', 'cancel', { kind: 'ghost', ic: 'close', title: '取消' })}</div>
    <p class="decl-q mode-title">選擇用法</p>
    <div class="mode-opts">
      ${opt('EXCLUSIVE', '專屬效果', t.ap, t.exclusive, ex, exWhy)}
      ${second !== null ? opt(isConv ? 'CONVERT' : 'GENERIC', second.label, second.ap, second.text, sec, secWhy) : ''}
    </div>
    <p class="muted small">${icon('info', 13)} 選擇後才開始指定目標；提交前不會消耗 AP 或卡牌。</p>
  </section>`;
}

function declarationPanel(c: Ctx): string {
  if (S === null || S.sel.kind !== 'card') return '';
  const sel = S.sel;
  const card = c.v.own?.hand.find((x) => x.id === sel.id);
  if (card === undefined) return '';
  const t = CARDS[card.definitionId];
  if (!c.actionPhase)
    return `<section class="panel decl">${cardDetail(card.definitionId)}${btn('關閉', 'cancel', { kind: 'ghost', size: 'sm' })}</section>`;
  if (sel.use === null) return modeChooser(c, card);
  if (sel.use === 'CONVERT') {
    const ok = c.legal.some(
      (a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === card.id,
    );
    const steps = [
      '從牌庫抽 1 張替換卡（牌庫空時先把既有棄牌堆洗成牌庫）',
      `「${t.name}」移入公開棄牌堆`,
      '本回合戰術轉換額度用完',
    ];
    return `<section class="panel decl conv" aria-label="戰術轉換">
      <div class="decl-head"><span class="decl-card">${t.name}</span><span class="badge badge-zero">戰術轉換・0 AP</span>${btn('', 'cancel', { kind: 'ghost', ic: 'close', title: '取消' })}</div>
      <ol class="conv-steps">${steps.map((s, i) => `<li class="${i < S!.convertSteps ? 'done' : ''}"><span class="step-n">${i + 1}</span>${s}</li>`).join('')}</ol>
      <p class="muted small">抽到的替換卡只有你看得到；對手只看到「抽 1 張」與來源卡進入棄牌堆。AP 為 0 時仍可使用。</p>
      <div class="decl-actions">${btn('返回', 'decl-back', { kind: 'ghost', size: 'sm', ic: 'back' })}${btn('確認轉換（0 AP）', 'convert', { kind: 'primary', disabled: !ok, ic: 'swap' })}</div>
    </section>`;
  }
  return cardTray(c, card);
}

/** Effective mode of the remaining candidates (null while both modes are still possible). */
function trayMode(cands: readonly PlayCardAction[]): 'EXCLUSIVE' | 'GENERIC' | null {
  const ms = new Set(cands.map((x) => x.mode));
  return ms.size === 1 ? ([...ms][0] as 'EXCLUSIVE' | 'GENERIC') : null;
}

/**
 * V2 出牌匣: compact, board-first. One prompt line (no step list), engine preview once complete,
 * 上一步 / 取消, and 「完成出牌」 only when the declaration may stop early (multi-unit cards).
 * A complete declaration with nothing more to add is submitted on the last board click.
 */
/** The ONE prompt line for the current card declaration (V2.1 F02: no duplicate hints). */
function cardPrompt(c: Ctx): string {
  if (S === null) return '';
  const sel = S.sel;
  if (sel.kind !== 'card' || sel.use === null || sel.use === 'CONVERT') return '';
  if (S.modePick !== null) return '選擇效果';
  const card = c.v.own?.hand.find((x) => x.id === sel.id);
  if (card === undefined) return '';
  const all = candsOf(c, card.id, sel.use);
  const d = declaration(all, sel.picks);
  if (all.length === 0) return '目前沒有合法宣告';
  const mode = trayMode(d.candidates.length > 0 ? d.candidates : all);
  const labels = stepLabels(card.definitionId, mode ?? 'EXCLUSIVE');
  if (d.next.length === 0) return '';
  if (d.complete !== null) return '可再選下一枚，或完成出牌';
  if (mode === null && sel.picks.length === 0) return '選擇棋子';
  return labels[sel.picks.length] ?? '選擇目標';
}

/** Short effect words for a card mode result: 護盾 +2 / 移動 / 傷害 … (from the engine preview). */
function effectWords(c: Ctx, p: Preview | null): string {
  if (p === null) return '';
  const sh = p.deltas.find((d) => d.shieldAfter > d.shieldBefore);
  if (sh !== undefined) {
    const u = c.units.get(sh.unitId);
    return `${u ? UNIT_GLYPH[u.type] : ''} 護盾 +${sh.shieldAfter - sh.shieldBefore}`;
  }
  return previewShort(c, p);
}

/**
 * V2.1 出牌匣: card name + AP, the single prompt line, and only the buttons the step needs
 * (上一步 / 取消 / 完成出牌). The board shows the targets and their numbers.
 */
function cardTray(c: Ctx, card: CardInstance): string {
  if (S === null) return '';
  const sel = S.sel;
  if (sel.kind !== 'card' || sel.use === null || sel.use === 'CONVERT') return '';
  const def = card.definitionId;
  const t = CARDS[def];
  const all = candsOf(c, card.id, sel.use);
  const d = declaration(all, sel.picks);
  const mode = trayMode(d.candidates.length > 0 ? d.candidates : all);
  const head = `<div class="decl-head"><span class="decl-card">${t.name}</span>${
    mode === null && t.second !== null
      ? `<span class="badge">${t.ap} AP</span>`
      : `<span class="badge">${modeLabel(mode ?? 'EXCLUSIVE', def)}・${mode === 'GENERIC' ? (t.second?.ap ?? t.ap) : t.ap} AP</span>`
  }${btn('', 'cancel', { kind: 'ghost', ic: 'close', title: '取消（Esc）' })}</div>`;
  if (S.modePick !== null) {
    const opts = S.modePick
      .map((a, i) => {
        const p = preview(a);
        return `<button type="button" class="mode-opt fx-opt" data-act="mode-pick" data-i="${i}"><span class="mode-big">${esc(effectWords(c, p))}</span><span class="mode-sub">${modeLabel(a.mode, def)}・${apOf(a, def)} AP</span></button>`;
      })
      .join('');
    return `<section class="panel decl tray popover" aria-label="選擇效果">${head}
      <div class="mode-opts two">${opts}</div>
      <div class="decl-actions">${btn('上一步', 'decl-back', { kind: 'ghost', size: 'sm', ic: 'back' })}${btn('取消', 'cancel', { kind: 'ghost', size: 'sm' })}</div>
    </section>`;
  }
  const nk = d.next[0]?.k;
  const prompt = cardPrompt(c);
  return `<section class="panel decl tray" aria-label="出牌">${head}
    ${prompt !== '' ? `<p class="decl-q">${icon(nk === 'cell' ? 'move' : nk === 'target' ? 'attack' : 'info', 15)}${prompt}</p>` : ''}
    <div class="decl-actions">
      ${sel.picks.length > 0 ? btn('上一步', 'decl-back', { kind: 'ghost', size: 'sm', ic: 'back' }) : ''}
      ${btn('取消', 'cancel', { kind: 'ghost', size: 'sm' })}
      ${d.complete !== null ? btn('完成出牌', 'decl-finish', { kind: 'primary', size: 'sm', ic: 'check' }) : ''}
    </div>
  </section>`;
}

function previewShort(c: Ctx, p: Preview): string {
  if (S === null) return '';
  const parts: string[] = [];
  for (const d of p.deltas) {
    const u = c.units.get(d.unitId);
    if (!u) continue;
    if (d.shieldAfter > d.shieldBefore)
      parts.push(`${UNIT_GLYPH[u.type]} 護盾 ${d.shieldBefore}→${d.shieldAfter}`);
    else if (d.killed) parts.push(`${UNIT_GLYPH[u.type]} 擊殺`);
    else if (d.hpAfter !== d.hpBefore)
      parts.push(`${UNIT_GLYPH[u.type]} HP ${d.hpBefore}→${d.hpAfter}`);
  }
  for (const m of p.moved) {
    const u = c.units.get(m.unitId);
    if (u) parts.push(`${UNIT_GLYPH[u.type]} → ${cellName(m.to)}`);
  }
  return parts.join('・') || '無數值變化';
}

function previewList(c: Ctx, p: Preview, final: boolean): string {
  if (S === null) return '';
  const rows: string[] = [];
  for (const m of p.moved) {
    const u = c.units.get(m.unitId);
    if (u)
      rows.push(
        `<li>${icon('move', 13)}${shortSide(u.owner, S.viewer)}${UNIT_GLYPH[u.type]} 移動至 ${cellName(m.to)}</li>`,
      );
  }
  for (const d of p.deltas) {
    const u = c.units.get(d.unitId);
    if (!u) continue;
    const sh = d.shieldBefore !== d.shieldAfter ? `・護盾 ${d.shieldBefore}→${d.shieldAfter}` : '';
    rows.push(
      `<li class="${d.killed ? 'kill' : ''}">${icon(d.hpAfter < d.hpBefore || d.killed ? 'attack' : 'shield', 13)}${shortSide(u.owner, S.viewer)}${UNIT_GLYPH[u.type]} HP ${d.hpBefore}→${d.killed ? 0 : d.hpAfter}${sh}${d.killed ? '<b>擊殺</b>' : ''}${d.hpAfter === d.hpBefore && !d.killed && d.shieldAfter < d.shieldBefore ? '<b>護盾全吸收</b>' : ''}</li>`,
    );
  }
  const res = p.result;
  if (res !== null)
    rows.push(
      `<li class="win">${icon('star', 13)}<b>${res.kind === 'WIN' && res.winner === S.viewer ? '立即勝利' : '對局結束'}：${REASON_TEXT[res.reason].title}</b></li>`,
    );
  return `<div class="preview"><p class="preview-title">${final ? '最終預覽' : '預覽'}（引擎試算）</p><ul>${rows.join('') || '<li class="muted">沒有數值變化</li>'}</ul></div>`;
}

function attackConfirm(c: Ctx): string {
  if (S === null || S.pendingAttack === null) return '';
  const { unitId, targetId } = S.pendingAttack;
  const a = c.units.get(unitId);
  const t = c.units.get(targetId);
  if (a === undefined || t === undefined) return '';
  const action: MatchAction = { type: 'BASIC_ATTACK', seat: S.viewer, unitId, targetId };
  const legal = c.legal.some(
    (x) => x.type === 'BASIC_ATTACK' && x.unitId === unitId && x.targetId === targetId,
  );
  const p = legal ? preview(action) : null;
  const counter = (RULES.counters[a.type]?.[t.type] ?? 0) > 0;
  return `<section class="panel decl" aria-label="攻擊確認">
    <div class="decl-head"><span class="decl-card">基本攻擊</span><span class="badge">1 AP</span>${btn('', 'cancel', { kind: 'ghost', ic: 'close', title: '取消' })}</div>
    <div class="vs">${pieceHTML(a, S.viewer, { big: true })}<span class="vs-arrow">${icon('attack', 20)}</span>${pieceHTML(t, S.viewer, { big: true })}</div>
    <p class="small">${shortSide(a.owner, S.viewer)}${UNIT_NAME[a.type]} → ${shortSide(t.owner, S.viewer)}${UNIT_NAME[t.type]}${counter ? '<span class="badge badge-counter">相剋 +1</span>' : ''}${t.shield > 0 ? `<span class="badge">護盾 ${t.shield}</span>` : ''}</p>
    ${p !== null ? previewList(c, p, false) : '<p class="issue">此目標目前不可攻擊。</p>'}
    <div class="decl-actions">${btn('取消', 'cancel', { kind: 'ghost', size: 'sm' })}${btn(isWinFor(p, S.viewer) ? '攻擊・立即勝利' : '確認攻擊（1 AP）', 'attack-confirm', { kind: 'primary', disabled: p === null, ic: 'attack' })}</div>
  </section>`;
}

function unitDetailPanel(c: Ctx): string {
  if (S === null) return '';
  const sel = S.sel;
  if (sel.kind !== 'unit') {
    return `<section class="panel unit-panel empty"><h2 class="panel-title">${icon('info', 16)}所選棋子</h2><p class="muted">點擊棋子查看 HP、護盾、移動與攻擊規則。</p>
      <ul class="legend"><li><span class="lg-move"></span>可移動</li><li><span class="lg-attack"></span>可攻擊</li><li><span class="lg-win">勝</span>立即勝利</li><li><span class="lg-zoc"></span>阻擊格（只影響騎兵）</li></ul></section>`;
  }
  const u = c.units.get(sel.id);
  if (u === undefined) return '';
  const own = u.owner === S.viewer;
  const moved = c.v.turn.activeSeat === u.owner && c.v.turn.movedUnitIds.includes(u.id);
  const attacked = c.v.turn.activeSeat === u.owner && c.v.turn.attackedUnitIds.includes(u.id);
  const o = own ? unitOptions(c, u.id) : { moves: [], attacks: [] };
  const why = unitBlockReason(c, u);
  return `<section class="panel unit-panel" aria-label="所選棋子">
    <div class="up-head">${pieceHTML(u, S.viewer, { big: true })}<div><b>${shortSide(u.owner, S.viewer)}${UNIT_NAME[u.type]}</b><small>${cellName(u.position)}</small></div>${btn('', 'cancel', { kind: 'ghost', ic: 'close', title: '取消選取' })}</div>
    <div class="up-stats"><span>HP ${hpPips(u.hp, u.maxHp)} <b>${u.hp}/${u.maxHp}</b></span>${u.shield > 0 ? `<span>${shieldBadge(u.shield)} 護盾 ${u.shield}（到持有者下回合開始）</span>` : ''}</div>
    <div class="up-flags">${moved ? '<span class="badge">已移動</span>' : ''}${attacked ? '<span class="badge">已攻擊</span>' : ''}${own && !moved && !attacked && c.myTurn ? '<span class="badge badge-ok">可行動</span>' : ''}</div>
    <dl class="kv">
      <div><dt>移動</dt><dd>${unitMoveText(u.type, RULES.units.CAVALRY.movement.basic.maxDistance)}</dd></div>
      <div><dt>攻擊</dt><dd>${UNIT_ATTACK[u.type]}</dd></div>
      <div><dt>相剋</dt><dd>${UNIT_COUNTER[u.type]}</dd></div>
    </dl>
    <p class="small muted">${UNIT_ROLE[u.type]}</p>
    ${own && c.myTurn ? `<p class="up-legal">${o.moves.length + o.attacks.length > 0 ? `${icon('move', 13)} ${o.moves.length} 個移動 ・ ${icon('attack', 13)} ${o.attacks.length} 個攻擊目標` : `<span class="issue">${why.join('；') || '沒有可執行的基本動作'}</span>`}</p>` : ''}
  </section>`;
}

function discardPanel(c: Ctx): string {
  if (S === null) return '';
  const hand = c.v.own?.hand ?? [];
  const need = hand.length - RULES.turn.handLimit;
  const n = S.discardSel.length;
  return `<section class="panel decl discard" aria-label="棄牌階段">
    <div class="decl-head"><span class="decl-card">棄牌階段</span><span class="badge badge-warn">需棄 ${need} 張</span></div>
    <p class="big-count"><b>${hand.length}</b> 張手牌 → 留下 <b>${RULES.turn.handLimit}</b> 張・已選 <b class="${n === need ? 'ok' : ''}">${n}</b> / ${need}</p>
    <ul class="small rules-list">
      <li>點選手牌標記要棄掉的牌（棄掉的牌會公開）。</li>
      <li>與行動階段共用同一個回合期限，不會延長。</li>
      <li>超時會自動棄掉<b>最早取得</b>的牌（標示「超時將棄」）。</li>
      <li>此階段不可移動、攻擊、出牌或戰術轉換；仍可投降。</li>
    </ul>
    <p class="m-only">點選下方手牌。超時自動棄掉「最早取得」的牌；與行動共用回合期限。</p>
    <div class="decl-actions">${btn('清除選擇', 'dsel-clear', { kind: 'ghost', size: 'sm', disabled: n === 0 })}${btn(`確認棄牌（${n}/${need}）`, 'discard-confirm', { kind: 'primary', disabled: n !== need, ic: 'trash' })}</div>
  </section>`;
}

function aiStatus(c: Ctx): string {
  if (S === null || S.mode === 'hotseat' || c.finished || c.v.turn.activeSeat !== AI_SEAT)
    return '';
  const speed = (n: 0 | 1 | 2, l: string) =>
    `<button type="button" class="${cls('chip', settings.speed === n && 'on')}" data-act="speed" data-n="${n}" aria-pressed="${settings.speed === n}">${l}</button>`;
  return `<div class="ai-bar" role="status" aria-live="polite">
    <span class="ai-dot ${S.aiThinking ? 'thinking' : ''}"></span>
    <b>對手（AI）回合</b><span class="muted">${S.aiBusy ? (S.aiThinking ? '思考中…' : '執行行動…') : '等待播放'}</span>
    <span class="ai-lock">${icon('lock', 13)}輸入已鎖定</span>
    <span class="speed" role="group" aria-label="播放速度">${speed(1, '正常')}${speed(2, '快速')}${speed(0, '簡化')}</span>
    ${S.mode === 'view' && !S.aiBusy ? btn('讓 AI 行動', 'ai-go', { kind: 'primary', size: 'sm', ic: 'play' }) : ''}
  </div>`;
}

function actionBar(c: Ctx): string {
  if (S === null) return '';
  const endOk = c.legal.some((a) => a.type === 'END_TURN');
  const hand = c.v.own?.hand.length ?? 0;
  const willDiscard = endOk && hand > RULES.turn.handLimit;
  const ap = c.v.turn.actionPoints;
  const mobile = isMobile();
  const aiTurn = !c.myTurn && !c.finished && S.mode !== 'hotseat';
  if (mobile && c.myTurn) {
    // Mobile: the fixed bar becomes contextual so the confirm button is always reachable.
    const sel = S.sel;
    if (c.discardPhase) {
      const need = (c.v.own?.hand.length ?? 0) - RULES.turn.handLimit;
      return `<div class="action-bar ctx">${btn('清除', 'dsel-clear', { kind: 'ghost', size: 'sm', disabled: S.discardSel.length === 0 })}${btn(`確認棄牌（${S.discardSel.length}/${need}）`, 'discard-confirm', { kind: 'primary', size: 'lg', ic: 'trash', disabled: S.discardSel.length !== need })}</div>`;
    }
    if (S.pendingAttack !== null) {
      const pa = S.pendingAttack;
      const p = preview({
        type: 'BASIC_ATTACK',
        seat: S.viewer,
        unitId: pa.unitId,
        targetId: pa.targetId,
      });
      return `<div class="action-bar ctx">${btn('取消', 'cancel', { kind: 'ghost', size: 'sm' })}${btn(isWinFor(p, S.viewer) ? '攻擊・立即勝利' : '確認攻擊（1 AP）', 'attack-confirm', { kind: 'primary', size: 'lg', ic: 'attack', disabled: p === null })}</div>`;
    }
    if (sel.kind === 'card' && sel.use === 'CONVERT') {
      const ok = c.legal.some(
        (a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === sel.id,
      );
      return `<div class="action-bar ctx">${btn('返回', 'decl-back', { kind: 'ghost', size: 'sm', ic: 'back' })}${btn('確認轉換（0 AP）', 'convert', { kind: 'primary', size: 'lg', ic: 'swap', disabled: !ok })}</div>`;
    }
    if (sel.kind === 'card' && sel.use !== null && sel.use !== 'CONVERT') {
      const card = c.v.own?.hand.find((x) => x.id === sel.id);
      void card;
      const d = declaration(candsOf(c, sel.id, sel.use), sel.picks);
      // normally a complete declaration auto-submits; the button covers optional continuations
      const optional = d.complete !== null && S.modePick === null;
      const card2 = card !== undefined ? CARDS[card.definitionId] : null;
      return `<div class="action-bar ctx">${btn('取消', 'cancel', { kind: 'ghost', size: 'sm', ic: 'close' })}${sel.picks.length > 0 ? btn('上一步', 'decl-back', { kind: 'ghost', size: 'sm', ic: 'back' }) : ''}<span class="ab-card">${card2 !== null ? `<b>${card2.name}</b>` : ''}</span>${optional ? btn('完成出牌', 'decl-finish', { kind: 'primary', size: 'lg', ic: 'check' }) : ''}</div>`;
    }
    if (sel.kind === 'card') {
      return `<div class="action-bar ctx">${btn('取消選卡', 'cancel', { kind: 'ghost', size: 'sm', ic: 'close' })}</div>`;
    }
  }
  return `<div class="action-bar">
    ${mobile ? btn('紀錄', 'sheet', { kind: 'ghost', ic: 'log', data: { s: 'log' }, size: 'sm' }) : ''}
    ${mobile ? btn('棋子', 'sheet', { kind: 'ghost', ic: 'info', data: { s: 'unit' }, size: 'sm', disabled: S.sel.kind !== 'unit' }) : ''}
    ${
      c.finished
        ? btn('查看結算', 'show-result', { kind: 'primary', size: 'lg' })
        : aiTurn
          ? `<span class="end-wait">${icon('hourglass', 18)}AI 行動中</span>`
          : c.discardPhase
            ? `<span class="end-wait">棄牌中…</span>`
            : `<button type="button" class="${cls('btn btn-end', ap > 0 && 'has-ap')}" data-act="end" ${endOk ? '' : 'disabled'}><span>結束回合</span><small>${!endOk ? '非你的回合' : willDiscard ? `手牌 ${hand} 張・將進入棄牌` : ap > 0 ? `尚有 ${ap} AP 未用` : 'AP 已用完'}</small></button>`
    }
  </div>`;
}

function logLine(e: PlayerEvent, c: Ctx): string | null {
  if (S === null) return null;
  const viewer = S.viewer;
  const who = (s: Seat) =>
    `<span class="who ${s === viewer ? 'own' : 'enemy'}">${sideName(s, viewer, S!.mode)}</span>`;
  const unit = (id: string) => {
    const u = c.units.get(id) ?? seenUnits.get(id);
    return u ? `${shortSide(u.owner, viewer)}${UNIT_GLYPH[u.type]}` : '棋子';
  };
  switch (e.type) {
    case 'TURN_STARTED':
      return `<li class="sep">— 第 ${e.turnNumber} 回合・${who(e.seat)}・${e.actionPoints} AP —</li>`;
    case 'UNIT_MOVED':
      return `<li>${who(e.seat)}移動 ${cellName(e.from)}→${cellName(e.to)}${e.stoppedByZoneOfControl ? '（被阻擊停下）' : ''}</li>`;
    case 'DAMAGE_RESOLVED':
      return `<li>${unit(e.attackerId)} 攻擊 ${unit(e.targetId)}：${e.rawDamage} 傷害${e.counterBonus > 0 ? '（相剋 +1）' : ''}${e.cardBonus > 0 ? `（卡牌 +${e.cardBonus}）` : ''}${e.absorbedDamage > 0 ? `・護盾吸收 ${e.absorbedDamage}` : ''}${e.killed ? '・<b>擊殺</b>' : `・剩 ${e.remainingHp} HP`}</li>`;
    case 'CARD_PLAYED':
      return `<li>${who(e.seat)}使用「${CARDS[e.definitionId].name}」${e.mode === 'GENERIC' ? '（通用）' : ''}</li>`;
    case 'TACTICAL_CONVERTED':
      return `<li>${who(e.seat)}戰術轉換「${CARDS[e.sourceDefinitionId].name}」</li>`;
    case 'CARDS_DRAWN':
      return `<li class="muted">${who(e.seat)}抽到 ${e.cards.map((x) => CARDS[x.definitionId].name).join('、')}</li>`;
    case 'CARDS_DRAWN_COUNT':
      return `<li class="muted">${who(e.seat)}抽 ${e.count} 張</li>`;
    case 'CARDS_DISCARDED':
      return `<li>${who(e.seat)}${e.reason === 'TIMEOUT_HAND_LIMIT' ? '超時自動' : ''}棄牌：${e.definitionIds.map((d) => CARDS[d].name).join('、')}</li>`;
    case 'SHIELD_GRANTED':
      return `<li>${unit(e.unitId)} 獲得護盾 ${e.shield}</li>`;
    case 'TURN_TIMED_OUT':
      return `<li class="warn">${who(e.seat)}回合超時${e.afk ? '（完全未操作）' : ''}</li>`;
    case 'PLAYER_SURRENDERED':
      return `<li class="warn">${who(e.seat)}投降</li>`;
    case 'GAME_FINISHED':
      return `<li class="sep"><b>對局結束：${REASON_TEXT[e.result.reason].title}</b></li>`;
    case 'DECK_SHUFFLED':
      return e.reason === 'RESHUFFLE'
        ? `<li class="muted">${who(e.seat)}棄牌堆洗回牌庫</li>`
        : null;
    default:
      return null;
  }
}

function logHTML(c: Ctx, max: number): string {
  if (S === null) return '';
  const lines = S.host
    .log(S.viewer)
    .map((x) => logLine(x.event, c))
    .filter((x): x is string => x !== null);
  const shown = lines.slice(-max);
  return `<ol class="log" aria-live="polite">${shown.length > 0 ? shown.join('') : '<li class="muted">（情境開始：尚無紀錄）</li>'}</ol>`;
}

function sheetHTML(c: Ctx, unitPanel: string, log: string): string {
  if (S === null || S.sheet === null) return '';
  let body = '';
  let title = '';
  if (S.sheet === 'log') {
    title = '戰鬥紀錄';
    body = log;
  } else if (S.sheet === 'unit') {
    title = '棋子詳情';
    body = unitPanel;
  } else if (S.sheet === 'card' && S.detailCard !== null) {
    const card = c.v.own?.hand.find((x) => x.id === S!.detailCard);
    title = '卡牌詳情';
    body = card
      ? cardDetail(card.definitionId) +
        (c.actionPhase && cardUsable(c, card.id)
          ? btn('使用這張卡', 'card', { kind: 'primary', data: { card: card.id } })
          : '')
      : '';
  } else if (S.sheet === 'piles') {
    title = '公開棄牌堆';
    body =
      ([S.viewer, S.viewer === 0 ? 1 : 0] as Seat[])
        .map(
          (s) =>
            `<h3 class="sub">${sideName(s, S!.viewer, S!.mode)}（${c.v.seats[s].discardPile.length}）</h3><div class="pile-grid">${c.v.seats[s].discardPile.map((d) => `<span class="mini-card">${CARDS[d].name}</span>`).join('') || '<span class="muted">（空）</span>'}</div>`,
        )
        .join('') + '<p class="muted small">棄牌堆公開卡種與張數；手牌內容與牌庫順序不公開。</p>';
  } else if (S.sheet === 'menu') {
    title = '選單';
    body = `<div class="menu-list">${btn('遊戲規則', 'nav', { ic: 'book', data: { to: '/rules' } })}${btn('設定', 'nav', { ic: 'gear', data: { to: '/rules/settings' } })}${btn('原型導覽', 'nav', { ic: 'info', data: { to: '/review' } })}${btn('回主選單', 'nav', { ic: 'back', data: { to: '/' } })}</div>`;
  }
  const mobile = isMobile();
  return `<div class="${cls('sheet-scrim', mobile ? 'm' : 'd')}" data-act="sheet-close"></div>
    <section class="${cls('sheet', mobile ? 'bottom' : 'dialog-panel')}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="sheet-grip" aria-hidden="true"></div>
      <div class="sheet-head"><b>${title}</b>${btn('', 'sheet-close', { kind: 'ghost', ic: 'close', title: '關閉' })}</div>
      <div class="sheet-body">${body}</div>
    </section>`;
}

function toastHTML(): string {
  if (S === null || S.toast === null) return '';
  return `<div class="toast toast-${S.toast.kind}" role="status" aria-live="polite">${esc(S.toast.text)}</div>`;
}

function dialogHTML(): string {
  if (S === null || !S.confirmSurrender) return '';
  return `<div class="sheet-scrim d" data-act="surrender-cancel"></div><section class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="sur-t">
    <h2 id="sur-t" class="h-sub">確定投降？</h2><p>投降會立即判負，無法復原。</p>
    <div class="decl-actions">${btn('取消', 'surrender-cancel', { kind: 'ghost' })}${btn('投降', 'surrender-confirm', { kind: 'danger', ic: 'flag' })}</div></section>`;
}

let resultHidden = false;
function resultOverlay(c: Ctx): string {
  if (S === null || c.v.result === null || resultHidden) return '';
  const r: GameResult = c.v.result;
  const viewer = S.viewer;
  const outcome = r.kind === 'DRAW' ? 'draw' : r.winner === viewer ? 'win' : 'lose';
  const big =
    S.mode === 'hotseat' && r.kind === 'WIN'
      ? `玩家 ${r.winner + 1} 勝利`
      : outcome === 'win'
        ? '勝利'
        : outcome === 'lose'
          ? '失敗'
          : '和局';
  const seal = outcome === 'win' ? '勝' : outcome === 'lose' ? '敗' : '和';
  const alive = (s: Seat) =>
    UNIT_TYPES.map(
      (t) =>
        `<span class="army-chip"><span class="glyph-sm ${s === viewer ? 'own' : 'enemy'}">${UNIT_GLYPH[t]}</span>${c.v.units.filter((u) => u.owner === s && u.type === t).length}</span>`,
    ).join('');
  const lk = c.countdowns.find((x) => x.status !== 'COUNTING');
  const rt = REASON_TEXT[r.reason];
  return `<div class="result-scrim"></div>
  <section class="result ${outcome} ${speedCls()}" role="dialog" aria-modal="true" aria-labelledby="res-t">
    <span class="result-seal" aria-hidden="true">${seal}</span>
    <h1 id="res-t" class="result-title">${big}</h1>
    <p class="result-reason"><b>${rt.title}</b><span class="mono">${r.reason}</span></p>
    <p class="muted">${rt.detail}</p>
    <dl class="result-stats">
      <div><dt>對局總回合</dt><dd><b>${c.v.turn.turnNumber}</b> 回合<small>雙方合計</small></dd></div>
      <div><dt>${sideName(viewer, viewer, S.mode)}存活</dt><dd>${alive(viewer)}</dd></div>
      <div><dt>${sideName(viewer === 0 ? 1 : 0, viewer, S.mode)}存活</dt><dd>${alive(viewer === 0 ? 1 : 0)}</dd></div>
      ${lk !== undefined ? `<div><dt>孤王倒數</dt><dd>${lk.seat === viewer ? '己方' : '對手'}・截止第 ${lk.deadlineTurn} 回合${lk.status === 'TIMED_OUT' ? '・倒數判負' : '・當時處於倒數中'}</dd></div>` : ''}
    </dl>
    <div class="todo-box"><b>${icon('info', 14)}待實作（需安全事件紀錄）</b><span>擊殺數、總傷害、關鍵回合、開始倒數的回合：PlayerView 不提供，需由伺服器保存的投影事件取得，原型不推算。</span></div>
    <div class="result-actions">
      ${btn('再來一局', 'again', { kind: 'primary', ic: 'play' })}
      ${btn('回主選單', 'nav', { data: { to: '/' }, ic: 'back' })}
      ${btn('觀看 Replay', 'noop', { disabled: true, title: '預留：尚未開放' })}
      ${btn('查看棋盤', 'hide-result', { kind: 'ghost', ic: 'eye' })}
    </div>
  </section>`;
}

// ============================================================== rules & settings

function miniGrid(
  center: UnitType,
  move: (dx: number, dy: number) => boolean,
  attack: (dx: number, dy: number) => boolean,
  size = 7,
) {
  const h = Math.floor(size / 2);
  const cells: string[] = [];
  for (let r = 0; r < size; r += 1)
    for (let q = 0; q < size; q += 1) {
      const dx = q - h;
      const dy = h - r;
      const isC = dx === 0 && dy === 0;
      const m = !isC && move(dx, dy);
      const a = !isC && attack(dx, dy);
      cells.push(
        `<span class="${cls('mg', (q + r) % 2 === 0 ? 'lt' : 'dk')}">${isC ? `<span class="piece own sm ${center === 'KING' ? 'king' : ''}"><span class="glyph">${UNIT_GLYPH[center]}</span></span>` : ''}${m ? '<span class="m-move"></span>' : ''}${a ? '<span class="m-attack"><i></i><i></i><i></i><i></i></span>' : ''}</span>`,
      );
    }
  return `<div class="mini-grid" style="--n:${size}" role="img" aria-label="${UNIT_NAME[center]}的移動與攻擊範圍">${cells.join('')}</div>`;
}

function rulesScreen(tab: 'rules' | 'settings'): string {
  const cross1 = (dx: number, dy: number) => Math.abs(dx) + Math.abs(dy) === 1;
  const eight1 = (dx: number, dy: number) => Math.max(Math.abs(dx), Math.abs(dy)) === 1;
  const diag1 = (dx: number, dy: number) => Math.abs(dx) === 1 && Math.abs(dy) === 1;
  const cavMax = RULES.units.CAVALRY.movement.basic.maxDistance;
  const cavBasic = (dx: number, dy: number) =>
    (dx === 0 || dy === 0) &&
    Math.abs(dx) + Math.abs(dy) >= 1 &&
    Math.abs(dx) + Math.abs(dy) <= cavMax;
  const archer = (dx: number, dy: number) => {
    const m = Math.abs(dx) + Math.abs(dy);
    return m >= 2 && m <= 3;
  };
  const unitCard = (
    t: UnitType,
    mv: (a: number, b: number) => boolean,
    at: (a: number, b: number) => boolean,
  ) => `<article class="rule-unit">
      ${miniGrid(t, mv, at)}
      <div><h3 class="h-sub"><span class="glyph-sm own">${UNIT_GLYPH[t]}</span>${UNIT_NAME[t]}</h3>
      <p class="small">HP ${RULES.units[t].hp}・成本 ${RULES.units[t].cost}${t === 'KING' ? '（必帶 1）' : `・上限 ${RULES.units[t].maxCount ?? 4}`}</p>
      <dl class="kv"><div><dt>移動</dt><dd>${unitMoveText(t, RULES.units.CAVALRY.movement.basic.maxDistance)}</dd></div><div><dt>攻擊</dt><dd>${UNIT_ATTACK[t]}</dd></div><div><dt>相剋</dt><dd>${UNIT_COUNTER[t]}</dd></div></dl>
      <p class="small muted">${UNIT_ROLE[t]}</p></div>
    </article>`;
  const toggle = (k: keyof typeof settings, label: string, desc: string) =>
    `<label class="toggle"><input type="checkbox" data-act="setting" data-k="${k}" ${settings[k] === true ? 'checked' : ''}><span class="tg"></span><span><b>${label}</b><small>${desc}</small></span></label>`;
  const rules = `
    <nav class="toc" aria-label="規則目錄">${['兵種', '相剋', '回合與 AP', '卡牌', '護盾', '戰術轉換', '本陣與勝負', '孤王倒數', '和局'].map((t, i) => `<a href="#/rules" data-act="scroll" data-id="r${i}">${t}</a>`).join('')}</nav>
    <section id="r0" class="rule-sec"><h2 class="h-sec">四種兵種</h2><p class="muted small">${icon('move', 13)} 圓圈 = 基本移動　${icon('attack', 13)} 角框 = 攻擊範圍。棋盤 7×7，每格最多 1 枚，不可穿越棋子。</p>
      <div class="rule-units">${unitCard('KING', eight1, eight1)}${unitCard('INFANTRY', cross1, cross1)}${unitCard('ARCHER', diag1, archer)}${unitCard('CAVALRY', cavBasic, cross1)}</div>${RULES.version === 'v1.4-playtest' ? '<p class="small playtest-note"><b>v1.4-playtest（真人測試）</b>：騎兵基礎移動改為直線 1~2 格（不可轉彎、不可穿越、ZoC 照常）。此規則尚未經正式平衡驗證，需同步至正式引擎。</p>' : ''}
      <p class="small">步兵的上下左右相鄰格是<b>阻擊格</b>：敵方騎兵每進入一格就檢查，進入阻擊格即停下（只影響騎兵）。</p></section>
    <section id="r1" class="rule-sec"><h2 class="h-sec">兵種相剋</h2><div class="counter-tri" role="img" aria-label="弓剋步、步剋馬、馬剋弓">
      <span class="ct-node">弓</span><span class="ct-arrow">剋 →</span><span class="ct-node">步</span><span class="ct-arrow">剋 →</span><span class="ct-node">馬</span><span class="ct-arrow">剋 →</span><span class="ct-node">弓</span></div>
      <p class="small">相剋時傷害 +1。主帥不參與相剋。無命中率、暴擊或反擊。</p></section>
    <section id="r2" class="rule-sec"><h2 class="h-sec">回合與 AP</h2><ul class="rules-list">
      <li>每回合 <b>2 AP</b>；整局先手的第 1 回合只有 <b>1 AP</b>。回合開始抽 2 張。</li>
      <li>基本移動、基本攻擊各 1 AP；每枚棋子每回合最多移動 1 次、攻擊 1 次（不論來源）。</li>
      <li>AP 歸零<b>不會</b>自動結束回合（仍可 0 AP 戰術轉換）。回合時間於開局前設定（不限時／30／45／60／90 秒，預設 45；行動與棄牌共用），對局中不可更改。佈陣 60 秒。</li>
      <li>回合數為<b>雙方合計</b>（全域回合），上限 60。</li></ul></section>
    <section id="r3" class="rule-sec"><h2 class="h-sec">十種卡牌</h2><p class="small muted">牌組 30 張，雙方相同、各自洗牌。初始手牌 4，回合結束時手牌上限 6（超過需棄牌）。</p>
      <div class="card-gallery">${CARD_ORDER.map((d) => `<div class="cg-item">${cardFace(d, { size: 'md' })}<small>×${CARDS[d].count}</small></div>`).join('')}</div></section>
    <section id="r4" class="rule-sec"><h2 class="h-sec">護盾</h2><p class="small">護盾先吸收傷害，不疊加（取較大值），到<b>持有者下一個回合開始</b>時清除。完全被護盾吸收的攻擊不算進展。</p></section>
    <section id="r5" class="rule-sec"><h2 class="h-sec">戰術轉換</h2><ol class="rules-list"><li>萬箭齊發或鐵騎衝鋒的第二種用法，<b>0 AP</b>。</li><li>先從牌庫抽 1 張替換卡（牌庫空時先把既有棄牌堆洗回）→ 再把來源卡放入公開棄牌堆。不會抽回剛轉換的那張。</li><li>每個己方回合限 1 次（兩種卡共用），只在己方行動階段；AP 為 0 也可用。</li></ol></section>
    <section id="r6" class="rule-sec"><h2 class="h-sec">本陣與勝負</h2><ul class="rules-list"><li><b>斬首</b>：敵方主帥 HP 歸零。</li><li><b>攻陷本陣</b>：以合法移動的終點進入敵方本陣（本陣 = 亮陣時主帥所在格，永久固定，不隨主帥移動）。本陣有棋子時不可進入；經過不算。</li><li>投降：戰鬥中任何時刻可投降，立即判負。連續 3 次完全未操作的超時判負。</li></ul></section>
    <section id="r7" class="rule-sec"><h2 class="h-sec">孤王倒數（v1.3）</h2><ul class="rules-list"><li>戰鬥中失去所有普通兵種、只剩主帥時開始倒數：再進行 <b>5 個己方回合</b>（發生的那個回合不計）。</li><li>倒數期間一切照常，<b>斬首或攻陷本陣仍可反敗為勝</b>；第 5 個己方回合結束時仍未分勝負即判負。</li><li>畫面上的數字是<b>你自己的回合數</b>，不是雙方合計的回合數。</li><li>開局就只帶主帥的一方不適用倒數。</li></ul></section>
    <section id="r8" class="rule-sec"><h2 class="h-sec">和局</h2><ul class="rules-list"><li>連續 20 個回合（雙方合計）沒有任何 HP 損失 → 無進展和局。</li><li>第 60 回合結束仍未分勝負 → 回合上限和局。</li><li>不以剩餘棋子或 HP 判勝負。</li></ul></section>`;
  const set = `<section class="rule-sec"><h2 class="h-sec">設定</h2>
      <div class="settings">
        <div class="set-row"><b>動畫速度</b><span class="speed" role="radiogroup" aria-label="動畫速度">${(
          [
            [1, '正常 1×'],
            [2, '快速 2×'],
            [0, '簡化'],
          ] as const
        )
          .map(
            ([n, l]) =>
              `<button type="button" role="radio" aria-checked="${settings.speed === n}" class="${cls('chip', settings.speed === n && 'on')}" data-act="speed" data-n="${n}">${l}</button>`,
          )
          .join('')}</span></div>
        ${toggle('confirmAttack', '攻擊前確認', '點擊攻擊目標時先顯示預覽與確認按鈕（建議開啟）')}
        ${toggle('sound', '音效', '預留：原型沒有音效')}
        ${toggle('highContrast', '高對比', '加深格線、棋子外框與文字')}
        ${toggle('largeText', '大字', '介面文字放大約 12%')}
        ${toggle('reduceMotion', '減少動態', '關閉棋子移動動畫與閃爍提示')}
        <hr>
        ${toggle('timerPaused', '原型：暫停計時', '僅供設計審查；正式版沒有此選項')}
      </div></section>`;
  return `<main class="page rules" aria-labelledby="rules-t">
    <header class="page-head">${btn('返回', 'back', { kind: 'ghost', ic: 'back' })}${brandMark('sm')}</header>
    <h1 id="rules-t" class="h-display">${tab === 'rules' ? '遊戲規則' : '設定'}</h1>
    <div class="seg" role="tablist"><button type="button" role="tab" aria-selected="${tab === 'rules'}" class="${cls('seg-item', tab === 'rules' && 'on')}" data-act="nav" data-to="/rules">規則</button><button type="button" role="tab" aria-selected="${tab === 'settings'}" class="${cls('seg-item', tab === 'settings' && 'on')}" data-act="nav" data-to="/rules/settings">設定</button></div>
    ${tab === 'rules' ? rules : set}
  </main>`;
}

// ============================================================== review pages

function reviewScreen(): string {
  const groups = new Map<string, Scenario[]>();
  for (const s of SCENARIOS) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  const flows = [
    ['A', '主畫面 → 單人 → 佈陣 → 鎖定 → 亮陣 → 戰鬥', '/'],
    ['B', '選取棋子 → 移動 → 攻擊 → AP 變化 → 結束回合', '/s/midgame'],
    ['C', '選卡（或拖曳）→ 棋盤選棋子 → 指定目標即出牌（V2.1）', '/s/card-flow'],
    ['D', 'AP 歸零 → 戰術轉換 → 結束回合 → 棄牌', '/s/ap-zero'],
    ['E', '孤王警告 → 最後回合 → 勝利或失敗', '/s/lk-1'],
    ['F', '本機雙人 → 秘密佈陣 → 換手遮蔽', '/setup/hotseat'],
  ];
  return `<main class="page review" aria-labelledby="rv-t">
    <header class="page-head">${btn('主畫面', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/' } })}${brandMark('sm')}</header>
    <h1 id="rv-t" class="h-display">原型導覽 <span class="badge">Gameplay UX V2.1</span></h1>
    <p class="muted">Phase 2 設計審查用。所有棋盤情境由正式引擎的測試建構器建立並驗證；所有操作由正式引擎判定（情境使用原型限定的 v1.4-playtest：騎兵基礎移動 1~2 格，其餘同 v1.3）。</p>
    <div class="rv-links">${btn('設計系統', 'nav', { data: { to: '/design-system' }, ic: 'cards' })}${btn('畫面流程', 'nav', { data: { to: '/flow' }, ic: 'swap' })}${btn('規則與設定', 'nav', { data: { to: '/rules' }, ic: 'book' })}${btn('動畫展示', 'nav', { data: { to: '/animations' }, ic: 'play', kind: 'primary' })}${btn('開發者沙盒（預留）', 'nav', { data: { to: '/dev' }, ic: 'gear', kind: 'ghost' })}</div>
    <section class="rule-sec"><h2 class="h-sec">互動流程 A–F</h2><ol class="flow-list">${flows.map(([k, t, to]) => `<li><span class="flow-k">${k}</span><span>${t}</span>${btn('開始', 'nav', { data: { to: to ?? '/' }, size: 'sm', kind: 'primary' })}</li>`).join('')}</ol></section>
    ${[...groups.entries()].map(([g, list]) => `<section class="rule-sec"><h2 class="h-sec">${g}</h2><ul class="sc-list">${list.map((s) => `<li><a href="#/s/${s.id}"><b>${s.title}</b><small>${s.desc}</small></a></li>`).join('')}</ul></section>`).join('')}
  </main>`;
}

function flowScreen(): string {
  const node = (id: string, t: string, s: string, to?: string) =>
    `<a class="fl-node" ${to ? `href="#${to}"` : ''} id="fl-${id}"><b>${t}</b><small>${s}</small></a>`;
  return `<main class="page flow" aria-labelledby="fl-t">
    <header class="page-head">${btn('原型導覽', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/review' } })}${brandMark('sm')}</header>
    <h1 id="fl-t" class="h-display">畫面流程 Screen Flow</h1>
    <div class="flow-grid" role="img" aria-label="主要畫面流程">
      ${node('home', '01 主畫面', '單人・本機雙人・規則・設定', '/')}<span class="fl-arrow">→</span>
      ${node('setup', '02 對局設定', '回合時間 45 秒預設・AI BASELINE_1D1B', '/setup/ai')}<span class="fl-arrow">→</span>
      ${node('deploy', '03 秘密佈陣', '軍備 20・60 秒', '/setup/ai')}<span class="fl-arrow">→</span>
      ${node('wait', '04 等待・亮陣', '雙方鎖定 → 3 秒亮陣 → 先後手')}
      <span class="fl-down">↓</span>
      ${node('battle', '05–12 戰鬥', '選取・卡牌・轉換・棄牌・孤王', '/s/midgame')}<span class="fl-arrow">⇄</span>
      ${node('ai', '13 AI 回合', '逐步播放・輸入鎖定', '/s/ai-turn')}<span class="fl-arrow">⇄</span>
      ${node('mask', '14 換手遮蔽', '本機雙人：佈陣與每次換手', '/setup/hotseat')}
      <span class="fl-down">↓</span>
      ${node('result', '15 結算', '勝利・失敗・和局（7 種原因）', '/s/r-king')}<span class="fl-arrow">→</span>
      ${node('home2', '01 主畫面 / 再來一局', '')}
      <span class="fl-side">${node('rules', '16 規則與設定', '任何畫面可進入', '/rules')}${node('dev', '開發者沙盒', '隱藏入口（預留）', '/dev')}</span>
    </div>
    <section class="rule-sec"><h2 class="h-sec">狀態轉換（引擎階段）</h2>
      <p class="mono small">DEPLOYMENT →（雙方 LOCK 或超時自動補足）→ REVEAL（3 秒）→ BATTLE【TURN_START → ACTION → (DISCARD) → TURN_END】⇄ … → FINISHED</p>
      <p class="small muted">投降只在 BATTLE（佈陣 / 亮陣不可投降）。AI 回合與對手回合期間，玩家輸入鎖定，只能查看。</p></section>
  </main>`;
}

function devScreen(): string {
  return `<main class="page dev" aria-labelledby="dev-t">
    <header class="page-head">${btn('原型導覽', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/review' } })}${brandMark('sm')}</header>
    <h1 id="dev-t" class="h-display">Developer Balance Sandbox <span class="badge">預留</span></h1>
    <p class="muted">隱藏入口，不出現在一般玩家主畫面。用途：真人測試 F06 / F07 陣容失衡。本階段只保留資訊架構，所有控制項停用。</p>
    <div class="dev-grid">
      <label class="field"><span>Ruleset</span><select disabled><option>v1.3（正式）</option><option>v1.2-baseline（只讀對照）</option></select></label>
      <label class="field"><span>Seat 0 陣型</span><select disabled><option>F06 弓騎混合</option></select></label>
      <label class="field"><span>Seat 1 陣型</span><select disabled><option>F07 步騎混合</option></select></label>
      <label class="field"><span>固定 Seed</span><input disabled value="4301"></label>
      <label class="field"><span>對戰</span><select disabled><option>AI vs AI</option><option>真人 vs AI</option></select></label>
      <label class="field"><span>Replay 檢視</span><input disabled placeholder="載入 replay.json"></label>
    </div>
    <div class="todo-box"><b>${icon('info', 14)}開發需求（未實作）</b><span>數值編輯需要額外的 Ruleset 驗證：使用前以 rulesetIssues() 檢查正式欄位與實驗欄位不衝突，並沿用 resolveRuleset 的檢查與內容 hash。沙盒的 ruleset 選擇不得影響一般對局。</span></div>
  </main>`;
}

function designSystemScreen(): string {
  const sw = (name: string, v: string, role: string) =>
    `<div class="sw"><span class="sw-chip" style="background:var(${v})"></span><b>${name}</b><code>${v}</code><small>${role}</small></div>`;
  const demoUnit = (type: UnitType, owner: Seat, extra: Partial<ViewUnit> = {}) => ({
    id: `d-${type}-${owner}`,
    owner,
    type,
    hp: RULES.units[type].hp,
    maxHp: RULES.units[type].hp,
    shield: 0,
    position: { x: 0, y: 0 },
    ...extra,
  });
  const cellDemo = (label: string, inner: string, c = '') =>
    `<figure class="cell-demo"><div class="cell lt ${c}">${inner}</div><figcaption>${label}</figcaption></figure>`;
  return `<main class="page ds" aria-labelledby="ds-t">
    <header class="page-head">${btn('原型導覽', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/review' } })}${brandMark('sm')}</header>
    <h1 id="ds-t" class="h-display">設計系統 <span class="muted">Ink & Paper</span></h1>
    <p class="muted">Modern Ink-wash Tactical：紙張底色、墨色文字、靛藍（己方）與朱紅（敵方）兩種印泥色。狀態一律同時使用<b>形狀 / 圖示 / 文字</b>，不只靠顏色。</p>
    <section class="rule-sec"><h2 class="h-sec">色彩</h2><div class="sw-grid">
      ${sw('紙', '--paper', '頁面底色')}${sw('紙・面板', '--paper-2', '面板、卡片底')}${sw('紙・深', '--paper-3', '分隔、停用底')}
      ${sw('墨', '--ink', '主要文字、棋盤框')}${sw('墨・次', '--ink-2', '次要文字（4.5:1 以上）')}${sw('墨・線', '--line', '格線、邊框')}
      ${sw('靛藍（己方）', '--own', '己方棋子、己方提示、主要按鈕')}${sw('靛藍・淡', '--own-wash', '己方區塊底')}
      ${sw('朱紅（敵方）', '--enemy', '敵方棋子、攻擊提示')}${sw('朱紅・淡', '--enemy-wash', '敵方區塊底')}
      ${sw('赭金（勝）', '--gold', '立即勝利、選取外框')}${sw('赭・淡', '--gold-wash', '勝利提示底')}
      ${sw('琥珀（警示）', '--warn', '孤王倒數、計時警告')}${sw('棋盤・淺', '--cell-lt', '淺格')}${sw('棋盤・深', '--cell-dk', '深格（弓兵格色）')}
    </div></section>
    <section class="rule-sec"><h2 class="h-sec">字體與階層</h2>
      <div class="type-scale">
        <p class="t-display">紙上談兵 Display 40/48 襯線粗</p><p class="t-h1">標題 H1 28/36 襯線</p><p class="t-h2">標題 H2 20/28 襯線</p><p class="t-body">內文 15/24 無襯線・介面主要文字</p><p class="t-small">說明 13/20 無襯線・次要資訊</p><p class="t-micro">標籤 11/16・棋盤標籤、徽章</p><p class="t-num">數字 0123456789（等寬數字）</p>
      </div>
      <p class="small muted">襯線：Noto Serif TC（原型內嵌子集）；無襯線：PingFang TC / Noto Sans TC / 微軟正黑體。</p></section>
    <section class="rule-sec"><h2 class="h-sec">間距・圓角・陰影</h2><div class="space-row">${[4, 8, 12, 16, 24, 32, 48].map((n) => `<span class="sp" style="width:${n}px;height:${n}px" title="${n}px"></span><small>${n}</small>`).join('')}</div><p class="small">圓角：控制項 6・卡片 10・面板 / Sheet 16・棋子 50%（己方）/ 6（敵方）。陰影只用兩級：面板 1px、浮層 8/24。</p></section>
    <section class="rule-sec"><h2 class="h-sec">按鈕</h2><div class="demo-row">
      ${btn('主要', 'noop', { kind: 'primary' })}${btn('次要', 'noop')}${btn('文字', 'noop', { kind: 'ghost' })}${btn('危險', 'noop', { kind: 'danger', ic: 'flag' })}${btn('停用', 'noop', { kind: 'primary', disabled: true })}${btn('小', 'noop', { size: 'sm' })}
      <button type="button" class="btn btn-end has-ap"><span>結束回合</span><small>尚有 1 AP 未用</small></button></div>
      <p class="small muted">所有按鈕最小 44×44 觸控區；鍵盤焦點為 3px 靛藍外框 + 2px 紙色間隙。</p></section>
    <section class="rule-sec"><h2 class="h-sec">徽章・提示・計時</h2><div class="demo-row">
      <span class="badge">已移動</span><span class="badge badge-ok">可行動</span><span class="badge badge-counter">相剋 +1</span><span class="badge badge-zero">0 AP</span><span class="badge badge-warn">需棄 2 張</span><span class="badge badge-lone">${icon('hourglass', 12)}孤王 3</span><span class="badge badge-turn">行動中</span>
      ${apHTML(2, 2)}${apHTML(1, 2)}${apHTML(0, 2)}${apHTML(1, 1)}
      <span class="timer"><b>0:24</b><span class="timer-bar"><i style="width:80%"></i></span>${icon('clock', 16)}</span><span class="timer warn">${icon('clock', 16)}<b>0:07</b><span class="timer-bar"><i style="width:23%"></i></span></span><span class="timer paused">${icon('pause', 16)}<b>0:45</b><span class="timer-bar"><i style="width:100%"></i></span></span><span class="timer unlimited"><b>∞</b><span>不限時</span></span>
      <span class="tooltip-demo" role="tooltip">護盾 1：先吸收傷害，到持有者下回合開始清除</span></div></section>
    <section class="rule-sec"><h2 class="h-sec">棋子狀態</h2><div class="demo-row pieces-demo">
      ${(['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const).map((t) => `<figure>${pieceHTML(demoUnit(t, 0), 0, { big: true })}<figcaption>己方${UNIT_NAME[t]}</figcaption></figure>`).join('')}
      ${(['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const).map((t) => `<figure>${pieceHTML(demoUnit(t, 1), 0, { big: true })}<figcaption>敵方${UNIT_NAME[t]}</figcaption></figure>`).join('')}
      <figure>${pieceHTML(demoUnit('INFANTRY', 0), 0, { big: true, selected: true })}<figcaption>選取中</figcaption></figure>
      <figure>${pieceHTML(demoUnit('INFANTRY', 0, { hp: 2 }), 0, { big: true })}<figcaption>HP 2/4</figcaption></figure>
      <figure>${pieceHTML(demoUnit('INFANTRY', 1, { shield: 2 }), 0, { big: true })}<figcaption>護盾 2</figcaption></figure>
      <figure>${pieceHTML(demoUnit('CAVALRY', 0), 0, { big: true, moved: true })}<figcaption>已移動</figcaption></figure>
      <figure>${pieceHTML(demoUnit('ARCHER', 0), 0, { big: true, moved: true, attacked: true })}<figcaption>已移動＋已攻擊</figcaption></figure>
    </div><p class="small muted">己方 = 靛藍圓形棋；敵方 = 朱紅方形印章。形狀本身就能區分敵我（色弱可辨）。主帥有內圈。</p></section>
    <section class="rule-sec"><h2 class="h-sec">格子提示</h2><div class="demo-row">
      ${cellDemo('合法移動（圓圈）', '<span class="m-move"></span>', 'is-move')}
      ${cellDemo('合法攻擊（角框）', `${pieceHTML(demoUnit('ARCHER', 1), 0)}<span class="m-attack"><i></i><i></i><i></i><i></i></span>`, 'is-attack')}
      ${cellDemo('立即勝利', `${pieceHTML(demoUnit('KING', 1, { hp: 1 }), 0)}<span class="m-attack"><i></i><i></i><i></i><i></i></span><span class="m-win">${icon('star', 11)}勝</span>`, 'is-attack is-win')}
      ${cellDemo('攻陷本陣', `<span class="base-tag">${icon('gate', 12)}敵營</span><span class="m-move"></span><span class="m-win">${icon('star', 11)}陷</span>`, 'base base-enemy is-move is-win')}
      ${cellDemo('阻擊格（騎兵）', '', 'zoc')}
      ${cellDemo('多步驟已選 ①', `${pieceHTML(demoUnit('ARCHER', 0), 0)}<span class="m-pick">1</span>`)}
      ${cellDemo('下一步可選', `${pieceHTML(demoUnit('ARCHER', 0), 0)}<span class="m-next"></span>`, 'is-next')}
      ${cellDemo('己方本陣', `<span class="base-tag">${icon('gate', 12)}本陣</span>`, 'base base-own')}
      ${cellDemo('佈陣可放置', '<span class="m-place"></span>', 'can-place')}
    </div></section>
    <section class="rule-sec"><h2 class="h-sec">卡牌</h2><div class="card-gallery">${CARD_ORDER.map((d) => cardFace(d)).join('')}</div>
      <div class="demo-row">${cardFace('ARROW_VOLLEY', { selected: true })}${cardFace('HEAVY_STRIKE', { disabled: true, reason: 'AP 不足（需 2）' })}${cardFace('MARCH', { fresh: true })}${cardFace('GALLOP', { discard: true, mark: '超時將棄' })}${cardFace('FORTIFY', { size: 'sm' })}</div>
      <div class="demo-row">${cardDetail('CAVALRY_CHARGE')}</div></section>
    <section class="rule-sec"><h2 class="h-sec">孤王警告</h2>
      <div class="lk-wrap"><div class="lk lk-own"><span class="lk-seal">孤</span><div class="lk-body"><b>你只剩主帥：還有 5 個己方回合（含本回合）</b><small>斬首敵方主帥或攻陷敵方本陣仍可獲勝・第 18 回合結束時判負（全域回合）</small></div><span class="lk-num">5<small>己方回合</small></span></div>
      <div class="lk lk-own lk-final"><span class="lk-seal">孤</span><div class="lk-body"><b>最後一回合：本回合結束時若未斬首或攻陷本陣即判負</b><small>斬首敵方主帥或攻陷敵方本陣仍可獲勝・第 18 回合結束時判負（全域回合）</small></div><span class="lk-num">1<small>己方回合</small></span></div>
      <div class="lk lk-enemy"><span class="lk-seal">孤</span><div class="lk-body"><b>對手只剩主帥：再撐 4 個對手回合即獲勝</b><small>對手主帥仍可反擊（斬首 / 攻陷本陣）・對手於第 18 回合結束時判負</small></div><span class="lk-num">4<small>對手回合</small></span></div>
      <div class="lk lk-limit"><span class="lk-seal">孤</span><div class="lk-body"><b>你只剩主帥・回合上限將先到</b><small>截止回合（第 64 回合）晚於上限：第 60 回合結束時和局（若之前未分勝負）。</small></div><span class="lk-num">3<small>回合</small></span></div></div></section>
    <section class="rule-sec"><h2 class="h-sec">浮層</h2><div class="demo-row overlays">
      <div class="sheet bottom static"><div class="sheet-grip"></div><div class="sheet-head"><b>Bottom Sheet（Mobile）</b></div><div class="sheet-body small">最高 46% 視窗高度，固定在操作列上方，棋盤保持可見。</div></div>
      <div class="dialog static"><h2 class="h-sub">Dialog</h2><p class="small">只用於不可逆操作（投降）與結算。</p><div class="decl-actions">${btn('取消', 'noop', { kind: 'ghost' })}${btn('投降', 'noop', { kind: 'danger' })}</div></div>
      <div class="toast toast-warn static">Toast：敵方只剩主帥</div>
    </div></section>
  </main>`;
}

// ============================================================== animation showcase (Design Review only)

const demoHosts = new Map<string, LocalHost>();
const demoCtrls = new Map<string, AbortController>();
const demoSel = new Map<string, boolean>();
const demoHost = (d: Demo): LocalHost | null => {
  if (d.build === undefined) return null;
  let h = demoHosts.get(d.id);
  if (h === undefined) {
    h = d.build();
    demoHosts.set(d.id, h);
  }
  return h;
};

function stageBoard(
  units: readonly ViewUnit[],
  bases: readonly [Position, Position] | null,
  opts: { sel?: string; moves?: readonly Position[]; cls?: string } = {},
): string {
  const at = new Map(units.map((u) => [posKey(u.position), u]));
  const sel = opts.sel !== undefined ? units.find((u) => u.id === opts.sel) : undefined;
  const mv = new Set((opts.moves ?? []).map(posKey));
  const cells: string[] = [];
  for (let row = 0; row < H; row += 1)
    for (let col = 0; col < W; col += 1) {
      const p = fromScreen(col, row, 0);
      const u = at.get(posKey(p));
      const base = bases === null ? -1 : bases.findIndex((b) => b.x === p.x && b.y === p.y);
      const d = sel ? Math.abs(sel.position.x - p.x) + Math.abs(sel.position.y - p.y) : 0;
      cells.push(
        `<div class="${cls('cell', (p.x + p.y) % 2 === 0 ? 'lt' : 'dk', base >= 0 && 'base', base >= 0 && (base === 0 ? 'base-own' : 'base-enemy'), mv.has(posKey(p)) && 'is-move')}" data-x="${p.x}" data-y="${p.y}">${base >= 0 ? `<span class="base-tag">${base === 0 ? '本陣' : '敵營'}</span>` : ''}${u ? pieceHTML(u, 0, { selected: u.id === opts.sel }) : ''}${mv.has(posKey(p)) ? `<span class="m-move" style="--d:${d}"></span>` : ''}</div>`,
      );
    }
  return `<div class="board sc-board ${opts.cls ?? ''}" style="--cols:${W}">${cells.join('')}</div>`;
}

function demoBody(d: Demo): string {
  if (d.kind === 'lock') {
    const units = [
      { id: 'k', owner: 0 as Seat, type: 'KING' as UnitType, x: 3, y: 0 },
      { id: 'i1', owner: 0 as Seat, type: 'INFANTRY' as UnitType, x: 2, y: 1 },
      { id: 'i2', owner: 0 as Seat, type: 'INFANTRY' as UnitType, x: 4, y: 1 },
      { id: 'a1', owner: 0 as Seat, type: 'ARCHER' as UnitType, x: 2, y: 0 },
      { id: 'c1', owner: 0 as Seat, type: 'CAVALRY' as UnitType, x: 0, y: 1 },
    ].map((u) => ({
      ...u,
      hp: RULES.units[u.type].hp,
      maxHp: RULES.units[u.type].hp,
      shield: 0,
      position: { x: u.x, y: u.y },
    }));
    return `<div class="sc-stage">${stageBoard(units, null, { cls: 'deploy-mini' })}</div><div class="sc-hud"><span class="muted">對手：佈陣中（不顯示任何兵力資訊）</span></div>`;
  }
  if (d.kind === 'reveal') {
    const mk = (id: string, owner: Seat, type: UnitType, x: number, y: number) => ({
      id,
      owner,
      type,
      hp: RULES.units[type].hp,
      maxHp: RULES.units[type].hp,
      shield: 0,
      position: { x, y },
    });
    const units = [
      mk('k0', 0, 'KING', 3, 0),
      mk('i0', 0, 'INFANTRY', 2, 1),
      mk('i0b', 0, 'INFANTRY', 4, 1),
      mk('a0', 0, 'ARCHER', 2, 0),
      mk('c0', 0, 'CAVALRY', 0, 1),
      mk('k1', 1, 'KING', 3, 6),
      mk('i1', 1, 'INFANTRY', 3, 5),
      mk('a1', 1, 'ARCHER', 1, 6),
      mk('a1b', 1, 'ARCHER', 5, 6),
      mk('c1', 1, 'CAVALRY', 6, 5),
    ];
    const at = new Map(units.map((u) => [posKey(u.position), u]));
    const cells: string[] = [];
    for (let row = 0; row < H; row += 1)
      for (let col = 0; col < W; col += 1) {
        const p = fromScreen(col, row, 0);
        const u = at.get(posKey(p));
        cells.push(
          `<div class="${cls('cell', (p.x + p.y) % 2 === 0 ? 'lt' : 'dk')}" data-x="${p.x}" data-y="${p.y}">${u ? `<span class="rv ${u.owner === 0 ? 'rv-own' : 'rv-enemy'}" style="--i:${(u.owner === 0 ? 0 : 6) + ((row * W + col) % 6)}">${pieceHTML(u, 0)}</span>` : ''}</div>`,
        );
      }
    return `<div class="sc-stage"><div class="board sc-board reveal-play ${speedCls()}" style="--cols:${W}">${cells.join('')}</div><span class="fx-first ${speedCls()}">先</span></div><div class="sc-hud"><span class="muted">你先手：第 1 回合只有 1 AP</span></div>`;
  }
  if (d.kind === 'result') {
    const t = d.result ?? 'win';
    return `<div class="sc-stage sc-result"><section class="result mini ${t} ${speedCls()}"><span class="result-seal">${t === 'win' ? '勝' : t === 'lose' ? '敗' : '和'}</span><h3 class="result-title">${t === 'win' ? '勝利' : t === 'lose' ? '失敗' : '和局'}</h3><p class="muted small">${t === 'win' ? '斬首 KING_KILLED' : t === 'lose' ? '孤王倒數 LONE_KING_TIMEOUT' : '回合上限 DRAW_TURN_LIMIT'}</p></section></div>`;
  }
  const h = demoHost(d);
  if (h === null) return '';
  const v = h.view(0);
  if (v.phase !== 'BATTLE' && v.phase !== 'FINISHED') return '';
  const sel = d.kind === 'select' && demoSel.get(d.id) === true ? d.unit : undefined;
  const moves =
    sel !== undefined
      ? h
          .legal(0)
          .filter(
            (a): a is Extract<MatchAction, { type: 'BASIC_MOVE' }> =>
              a.type === 'BASIC_MOVE' && a.unitId === sel,
          )
          .map((a) => a.destination)
      : [];
  const maxAp = v.turn.turnNumber === 1 ? 1 : RULES.turn.actionPoints;
  const lk = getLoneKingCountdowns(v, RULES).find((c) => c.status === 'COUNTING');
  const hand = v.own?.hand ?? [];
  return `<div class="sc-stage">${stageBoard(v.units, v.bases, sel !== undefined ? { sel, moves } : {})}</div>
    <div class="sc-hud">
      <span data-hud="ap">${apHTML(v.turn.actionPoints, maxAp)}</span>
      <span data-hud="conv-0" class="${cls('conv', v.turn.tacticalConversionUsed && 'used')}">${icon('swap', 13)}轉換</span>
      <span data-hud="deck-0">${icon('deck', 13)}${v.seats[0].deckCount}</span>
      <span data-hud="pile-0">${icon('trash', 13)}${v.seats[0].discardPile.length}</span>
      <span class="sc-hand" data-hud="hand-0">${hand.map((c) => `<i>${CARDS[c.definitionId].name}</i>`).join('') || '<i class="muted">（無手牌）</i>'}</span>
      <span class="sc-opp">對手 <span data-hud="hand-1">${icon('cards', 13)}${v.seats[1].handCount}</span><span data-hud="deck-1">${icon('deck', 13)}${v.seats[1].deckCount}</span><span data-hud="pile-1">${icon('trash', 13)}${v.seats[1].discardPile.length}</span></span>
      ${lk ? `<span class="badge badge-lone">${icon('hourglass', 12)}${lk.seat === 0 ? '你' : '對手'}孤王 ${lk.remainingOwnTurns}</span>` : ''}
      ${v.result !== null ? `<span class="badge">${REASON_TEXT[v.result.reason].title}</span>` : ''}
    </div>`;
}

const speedCls = () => `m-${animMode()}`;

function showcaseScreen(): string {
  const groups = new Map<string, Demo[]>();
  for (const d of DEMOS) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
  const mode = animMode();
  return `<main class="page showcase" aria-labelledby="sc-t">
    <header class="page-head">${btn('原型導覽', 'nav', { kind: 'ghost', ic: 'back', data: { to: '/review' } })}${brandMark('sm')}</header>
    <h1 id="sc-t" class="h-display">動畫展示 <span class="muted">Animation Showcase</span></h1>
    <p class="muted">Design Review 專用，不出現在玩家主畫面。每個棋盤示範都由正式引擎建立狀態、執行真實動作，再把<b>投影事件</b>送進與遊戲畫面相同的動畫佇列播放；數字全部來自事件。</p>
    <div class="sc-toolbar">
      <span class="speed" role="radiogroup" aria-label="動畫模式">${(
        [
          [1, '正常 1×'],
          [2, '快速 2×'],
          [0, '簡化'],
        ] as const
      )
        .map(
          ([n, l]) =>
            `<button type="button" role="radio" aria-checked="${settings.speed === n}" class="${cls('chip', settings.speed === n && 'on')}" data-act="sc-speed" data-n="${n}">${l}</button>`,
        )
        .join('')}</span>
      ${mode === 'simple' && settings.speed !== 0 ? '<span class="badge badge-warn">減少動態：自動使用簡化模式</span>' : ''}
      ${btn('依序播放全部', 'demo-all', { kind: 'primary', ic: 'play', size: 'sm' })}
      ${btn('停止', 'demo-stop', { kind: 'ghost', size: 'sm' })}
    </div>
    ${[...groups.entries()]
      .map(
        ([g, list]) =>
          `<section class="sc-group"><h2 class="h-sec">${g}</h2><div class="sc-grid">${list
            .map(
              (d) => `<article class="sc-tile" data-demo="${d.id}">
        <div class="sc-head"><b>${d.title}</b><span class="sc-time">${icon('clock', 12)}${d.timing}</span></div>
        <div class="sc-body">${demoBody(d)}</div>
        <p class="sc-note">${d.note}</p>
        <div class="sc-actions">${btn('播放', 'demo-play', { kind: 'primary', size: 'sm', ic: 'play', data: { id: d.id } })}${btn('重設', 'demo-reset', { kind: 'ghost', size: 'sm', ic: 'undo', data: { id: d.id } })}</div>
      </article>`,
            )
            .join('')}</div></section>`,
      )
      .join('')}
  </main>`;
}

function demoTile(id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-demo="${id}"]`);
}
function resetDemo(id: string) {
  demoCtrls.get(id)?.abort();
  demoHosts.delete(id);
  demoSel.delete(id);
  const d = DEMOS.find((x) => x.id === id);
  const t = demoTile(id)?.querySelector<HTMLElement>('.sc-body');
  if (d && t) t.innerHTML = demoBody(d);
}

async function playDemo(id: string): Promise<void> {
  const d = DEMOS.find((x) => x.id === id);
  const tile = demoTile(id);
  if (!d || !tile) return;
  resetDemo(id);
  const body = tile.querySelector<HTMLElement>('.sc-body');
  if (!body) return;
  const ctrl = new AbortController();
  demoCtrls.set(id, ctrl);
  tile.classList.add('playing');
  try {
    if (d.kind === 'select') {
      await sleep(80);
      demoSel.set(id, true);
      body.innerHTML = demoBody(d);
      await sleep(900);
      return;
    }
    if (d.kind === 'lock') {
      const b = body.querySelector<HTMLElement>('.board');
      if (b) await playLockStamp(b, animMode(), ctrl.signal);
      return;
    }
    if (d.kind === 'reveal' || d.kind === 'result') {
      body.innerHTML = demoBody(d);
      await sleep(animMode() === 'simple' ? 300 : animMode() === 'fast' ? 600 : 1200);
      return;
    }
    const h = demoHost(d);
    if (h === null) return;
    const v0 = h.view(0);
    if (v0.phase !== 'BATTLE') return;
    const units = presOf(v0.units);
    const lk = getLoneKingCountdowns(v0, RULES);
    const seq = h.log(0).at(-1)?.seq ?? 0;
    for (const a of d.actions?.(h) ?? []) {
      const r = h.apply(a);
      if (!r.ok) throw new Error(r.message);
    }
    const events = h
      .log(0)
      .filter((e) => e.seq > seq)
      .map((e) => e.event);
    const board = body.querySelector<HTMLElement>('.board');
    if (!board) return;
    const stage = new Stage({
      board,
      hudRoot: tile,
      viewer: 0,
      units: new Map(units.map((u) => [u.id, { ...u }])),
      piece: (u) => pieceHTML(u, 0),
      mode: animMode,
      signal: ctrl.signal,
      sideName: (s) => (s === 0 ? '你' : '對手'),
    });
    try {
      await stage.play(events, lkExtras(lk, h.view(0), events));
    } finally {
      stage.dispose();
      body.innerHTML = demoBody(d);
    }
  } finally {
    tile.classList.remove('playing');
    if (demoCtrls.get(id) === ctrl) demoCtrls.delete(id);
  }
}

let demoAll: AbortController | null = null;
async function playAllDemos() {
  demoAll?.abort();
  const ctrl = new AbortController();
  demoAll = ctrl;
  for (const d of DEMOS) {
    if (ctrl.signal.aborted || route() !== '/animations') break;
    demoTile(d.id)?.scrollIntoView({
      block: 'center',
      behavior: animMode() === 'simple' ? 'auto' : 'smooth',
    });
    await sleep(animMode() === 'simple' ? 100 : 350);
    await playDemo(d.id);
    await sleep(animMode() === 'simple' ? 150 : 450);
  }
}

// ============================================================== events

root.addEventListener('click', (ev) => {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (el === null) {
    // V2 §3: clicking empty space outside board / hand / panels cancels a card or pending attack.
    const t = ev.target as HTMLElement;
    if (
      S !== null &&
      S.anim === null &&
      (S.sel.kind === 'card' || S.pendingAttack !== null) &&
      t.closest('.battle') !== null &&
      t.closest('.board, .hand, .panel, .action-bar, .m-decl, .sheet, .dialog') === null
    ) {
      S.sel = { kind: 'none' };
      S.pendingAttack = null;
      S.modePick = null;
      S.cancelArmed = false;
      render();
    }
    return;
  }
  if (el.hasAttribute('disabled')) return;
  const a = el.dataset['act'] ?? '';
  const d = el.dataset;
  // Input is locked while an animation plays (no double submit); only skip / viewing actions pass.
  if (S?.anim != null) {
    if (a === 'anim-skip' || a === 'nav') S.anim.abort();
    if (a === 'nav') go(d['to'] ?? '/');
    else if (a === 'speed') {
      settings.speed = Number(d['n']) as 0 | 1 | 2;
      saveSettings();
    }
    return;
  }
  switch (a) {
    case 'nav':
      if (d['to'] === '/' || d['to'] === '/review') S = null;
      go(d['to'] ?? '/');
      return;
    case 'back':
      history.length > 1 ? history.back() : go('/');
      return;
    case 'start':
      startMatch(d['mode'] === 'hotseat' ? 'hotseat' : 'ai');
      return;
    case 'scroll':
      ev.preventDefault();
      document
        .getElementById(d['id'] ?? '')
        ?.scrollIntoView({ behavior: settings.reduceMotion ? 'auto' : 'smooth' });
      return;
    case 'setting': {
      const k = d['k'] as keyof typeof settings;
      (settings as Record<string, unknown>)[k] = (el as HTMLInputElement).checked;
      saveSettings();
      render();
      return;
    }
    case 'speed':
      settings.speed = Number(d['n']) as 0 | 1 | 2;
      saveSettings();
      render();
      return;
    case 'noop':
      return;
    case 'pref-ruleset':
      settings.ruleset = (d['v'] as ProtoRulesetId) ?? DEFAULT_PROTO_RULESET;
      saveSettings();
      render();
      return;
    case 'pref-time':
      settings.turnTime = d['v'] === 'none' ? null : (Number(d['v']) as TurnTime);
      saveSettings();
      render();
      return;
    case 'sc-speed':
      settings.speed = Number(d['n']) as 0 | 1 | 2;
      saveSettings();
      render();
      return;
    case 'demo-play':
      void playDemo(d['id'] ?? '');
      return;
    case 'demo-reset':
      resetDemo(d['id'] ?? '');
      return;
    case 'demo-all':
      void playAllDemos();
      return;
    case 'demo-stop':
      demoAll?.abort();
      for (const c of demoCtrls.values()) c.abort();
      return;
  }
  if (S === null) return;
  const s = S;
  switch (a) {
    case 'unmask':
      s.mask = null;
      if (s.mode === 'hotseat') {
        const v = s.host.view(0);
        if (v.phase === 'DEPLOYMENT') s.viewer = 1;
        else if (v.phase === 'BATTLE') s.viewer = v.turn.activeSeat;
      }
      s.sel = { kind: 'none' };
      s.discardSel = [];
      resetTimer();
      render();
      return;
    // ---------------- deployment
    case 'dpick': {
      const t = d['type'] as UnitType;
      s.deployPick =
        s.deployPick?.kind === 'type' && s.deployPick.type === t ? null : { kind: 'type', type: t };
      render();
      return;
    }
    case 'dcell': {
      const p = { x: Number(d['x']), y: Number(d['y']) };
      const v = s.host.view(s.viewer);
      if (v.phase !== 'DEPLOYMENT' || v.own === null || v.own.locked) return;
      const u = v.own.units.find((x) => x.position.x === p.x && x.position.y === p.y);
      const pick = s.deployPick;
      if (pick?.kind === 'type' && u === undefined) {
        if (act({ type: 'PLACE_UNIT', seat: s.viewer, unitType: pick.type, position: p })) {
          if (pick.type === 'KING') s.deployPick = null;
        }
      } else if (pick?.kind === 'unit' && u === undefined) {
        if (act({ type: 'MOVE_DEPLOYED_UNIT', seat: s.viewer, unitId: pick.id, position: p }))
          s.deployPick = null;
      } else if (u !== undefined) {
        s.deployPick =
          pick?.kind === 'unit' && pick.id === u.id ? null : { kind: 'unit', id: u.id };
      } else {
        s.deployPick = null;
      }
      render();
      return;
    }
    case 'dremove':
      if (s.deployPick?.kind === 'unit')
        act({ type: 'REMOVE_DEPLOYED_UNIT', seat: s.viewer, unitId: s.deployPick.id });
      s.deployPick = null;
      render();
      return;
    case 'dpreset':
      act({ type: 'APPLY_FORMATION_PRESET', seat: s.viewer, presetId: d['id'] as 'BALANCED' });
      s.deployPick = null;
      render();
      return;
    case 'dauto':
      act({ type: 'AUTO_COMPLETE_DEPLOYMENT', seat: s.viewer });
      render();
      return;
    case 'dclear':
      act({ type: 'CLEAR_DEPLOYMENT', seat: s.viewer });
      s.deployPick = null;
      render();
      return;
    case 'dlock':
      if (act({ type: 'LOCK_DEPLOYMENT', seat: s.viewer })) {
        s.deployPick = null;
        render();
        const board = root.querySelector<HTMLElement>('.deploy-board');
        const ctrl = new AbortController();
        s.anim = ctrl;
        void (board ? playLockStamp(board, animMode(), ctrl.signal) : Promise.resolve()).then(
          () => {
            s.anim = null;
            afterAction();
          },
        );
      }
      return;
    // ---------------- battle
    case 'cell':
      onCell(Number(d['x']), Number(d['y']));
      return;
    case 'card':
      onCard(d['card'] ?? '');
      return;
    case 'card-info':
      s.detailCard = d['card'] ?? null;
      s.sheet = 'card';
      render();
      return;
    case 'use':
      if (el.getAttribute('aria-disabled') === 'true') return;
      if (s.sel.kind === 'card') s.sel = { ...s.sel, use: d['use'] as CardUse, picks: [] };
      render();
      return;
    case 'mode-pick': {
      const a = s.modePick?.[Number(d['i'])];
      if (a !== undefined) submitCard(a);
      return;
    }
    case 'quick-convert': {
      const src = d['card'] ?? '';
      const before = new Set(
        (s.host.view(s.viewer) as BattleView).own?.hand.map((x) => x.id) ?? [],
      );
      if (act({ type: 'TACTICAL_CONVERSION', seat: s.viewer, cardInstanceId: src })) {
        const after = (s.host.view(s.viewer) as BattleView).own?.hand ?? [];
        const fresh = after.find((x) => !before.has(x.id));
        s.fresh = fresh?.id ?? null;
        s.sel = { kind: 'none' };
        s.modePick = null;
        toast(
          `戰術轉換（0 AP）：抽到「${fresh ? CARDS[fresh.definitionId].name : '—'}」（只有你看得到）`,
          'good',
        );
        afterAction();
      }
      return;
    }
    case 'decl-back':
      s.cancelArmed = false;
      if (s.modePick !== null) {
        s.modePick = null;
        if (s.sel.kind === 'card') s.sel = { ...s.sel, picks: s.sel.picks.slice(0, -1) };
        render();
        return;
      }
      if (s.sel.kind === 'card') {
        if (s.sel.picks.length > 0) s.sel = { ...s.sel, picks: s.sel.picks.slice(0, -1) };
        else {
          const card = s.host.view(s.viewer);
          const def =
            card.phase === 'BATTLE'
              ? card.own?.hand.find((x) => x.id === (s.sel.kind === 'card' ? s.sel.id : ''))
                  ?.definitionId
              : undefined;
          void def;
          s.sel = { kind: 'none' };
        }
      }
      render();
      return;
    case 'decl-submit':
    case 'decl-finish': {
      const c = ctx();
      const sel = s.sel;
      if (c === null || sel.kind !== 'card' || sel.use === null || sel.use === 'CONVERT') return;
      const card = c.v.own?.hand.find((x) => x.id === sel.id);
      const dcl = declaration(candsOf(c, sel.id, sel.use), sel.picks);
      if (card !== undefined && dcl.completes.length > 0)
        finishCard(dcl.completes, card.definitionId);
      return;
    }
    case 'convert': {
      if (s.sel.kind !== 'card') return;
      const before = new Set(
        (s.host.view(s.viewer) as BattleView).own?.hand.map((x) => x.id) ?? [],
      );
      const src = s.sel.id;
      if (act({ type: 'TACTICAL_CONVERSION', seat: s.viewer, cardInstanceId: src })) {
        const after = (s.host.view(s.viewer) as BattleView).own?.hand ?? [];
        const fresh = after.find((x) => !before.has(x.id));
        s.fresh = fresh?.id ?? null;
        s.sel = { kind: 'none' };
        toast(
          `① 抽到「${fresh ? CARDS[fresh.definitionId].name : '—'}」（只有你看得到）→ ② 來源卡進入棄牌堆 → ③ 本回合轉換已使用`,
          'good',
        );
        afterAction();
      }
      return;
    }
    case 'attack-confirm':
      if (s.pendingAttack !== null) {
        const pa = s.pendingAttack;
        s.pendingAttack = null;
        if (act({ type: 'BASIC_ATTACK', seat: s.viewer, unitId: pa.unitId, targetId: pa.targetId }))
          afterAction();
      }
      return;
    case 'cancel':
      s.sel = { kind: 'none' };
      s.modePick = null;
      s.cancelArmed = false;
      s.pendingAttack = null;
      render();
      return;
    case 'end':
      if (act({ type: 'END_TURN', seat: s.viewer })) {
        s.sel = { kind: 'none' };
        s.pendingAttack = null;
        s.fresh = null;
        const v = s.host.view(s.viewer);
        if (v.phase === 'BATTLE' && v.turn.phase === 'DISCARD')
          toast(`手牌超過 ${RULES.turn.handLimit} 張：請選擇要棄的牌`, 'warn');
        afterAction();
      }
      return;
    case 'dpick-card': {
      const id = d['card'] ?? '';
      s.discardSel = s.discardSel.includes(id)
        ? s.discardSel.filter((x) => x !== id)
        : [...s.discardSel, id];
      render();
      return;
    }
    case 'dsel-clear':
      s.discardSel = [];
      render();
      return;
    case 'discard-confirm': {
      const legal = s.host.legal(s.viewer);
      const want = new Set(s.discardSel);
      const m = legal.find(
        (x) =>
          x.type === 'SELECT_DISCARDS' &&
          x.cardInstanceIds.length === want.size &&
          x.cardInstanceIds.every((i) => want.has(i)),
      );
      if (m !== undefined && act(m)) {
        s.discardSel = [];
        afterAction();
      }
      return;
    }
    case 'surrender':
      s.confirmSurrender = true;
      render();
      return;
    case 'surrender-cancel':
      s.confirmSurrender = false;
      render();
      return;
    case 'surrender-confirm':
      s.confirmSurrender = false;
      if (act({ type: 'SURRENDER', seat: s.viewer })) afterAction();
      return;
    case 'sheet':
      s.sheet = (d['s'] as Session['sheet']) ?? null;
      render();
      return;
    case 'menu':
      s.sheet = 'menu';
      render();
      return;
    case 'piles':
      s.sheet = 'piles';
      render();
      return;
    case 'sheet-close':
      s.sheet = null;
      render();
      return;
    case 'ai-go':
      void runAiTurn();
      return;
    case 'hide-result':
      resultHidden = true;
      render();
      return;
    case 'show-result':
      resultHidden = false;
      render();
      return;
    case 'again':
      resultHidden = false;
      if (s.scenario !== null) startScenario(s.scenario.id);
      else startMatch(s.mode === 'hotseat' ? 'hotseat' : 'ai');
      return;
  }
});

root.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement;
  if (ev.key === 'Escape' && S !== null) {
    S.sel = { kind: 'none' };
    S.modePick = null;
    S.cancelArmed = false;
    S.pendingAttack = null;
    S.sheet = null;
    S.confirmSurrender = false;
    render();
    return;
  }
  if (!t.classList.contains('cell')) return;
  const moves: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const m = moves[ev.key];
  if (m === undefined) return;
  ev.preventDefault();
  const cells = [...(t.parentElement?.children ?? [])] as HTMLElement[];
  const i = cells.indexOf(t);
  const col = (i % W) + m[0];
  const row = Math.floor(i / W) + m[1];
  if (col >= 0 && col < W && row >= 0 && row < H) cells[row * W + col]?.focus();
});

// ============================================================== drag a card onto the board (V2 §3)
// Optional on every device: click / tap stays the primary path. Drop = the same pick as a click.
let suppressClick = false;
let drag: null | {
  id: string;
  x0: number;
  y0: number;
  started: boolean;
  ghost: HTMLElement | null;
  over: HTMLElement | null;
  pointer: number;
} = null;
const cellAt = (x: number, y: number) =>
  (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(
    '.board .cell[data-act="cell"]',
  ) ?? null;
root.addEventListener('pointerdown', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('.hand [data-act="card"]');
  if (el === null || S === null || S.anim !== null || ev.button !== 0) return;
  if (el.classList.contains('disabled')) return;
  drag = {
    id: el.dataset['card'] ?? '',
    x0: ev.clientX,
    y0: ev.clientY,
    started: false,
    ghost: null,
    over: null,
    pointer: ev.pointerId,
  };
});
window.addEventListener('pointermove', (ev) => {
  if (drag === null || ev.pointerId !== drag.pointer || S === null) return;
  const dx = ev.clientX - drag.x0;
  const dy = ev.clientY - drag.y0;
  if (!drag.started) {
    // touch: only an upward drag starts card-drag (horizontal = scrolling the hand)
    if (Math.hypot(dx, dy) < 10 || (ev.pointerType === 'touch' && -dy < Math.abs(dx))) return;
    const src = root.querySelector<HTMLElement>(`.hand [data-card="${drag.id}"]`);
    if (!(S.sel.kind === 'card' && S.sel.id === drag.id)) onCard(drag.id);
    if (!(S.sel.kind === 'card' && S.sel.id === drag.id && S.sel.use !== 'CONVERT')) {
      drag = null;
      return;
    }
    drag.started = true;
    const g = document.createElement('div');
    g.className = 'drag-ghost';
    g.innerHTML = src?.querySelector('.card-name')?.outerHTML ?? '';
    document.body.appendChild(g);
    drag.ghost = g;
    document.body.classList.add('dragging-card');
  }
  if (drag.ghost !== null) {
    drag.ghost.style.left = `${ev.clientX}px`;
    drag.ghost.style.top = `${ev.clientY}px`;
  }
  const cell = cellAt(ev.clientX, ev.clientY);
  if (cell !== drag.over) {
    drag.over?.classList.remove('drop-hover');
    cell?.classList.add('drop-hover');
    drag.over = cell;
  }
});
const endDrag = (ev: PointerEvent) => {
  if (drag === null || ev.pointerId !== drag.pointer) return;
  const d = drag;
  drag = null;
  if (!d.started) return;
  suppressClick = true;
  window.setTimeout(() => (suppressClick = false), 0);
  d.ghost?.remove();
  d.over?.classList.remove('drop-hover');
  document.body.classList.remove('dragging-card');
  const cell = ev.type === 'pointerup' ? cellAt(ev.clientX, ev.clientY) : null;
  if (cell !== null) onCell(Number(cell.dataset['x']), Number(cell.dataset['y']));
};
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

function onCard(id: string) {
  if (S === null) return;
  const c = ctx();
  if (c === null) return;
  const card = c.v.own?.hand.find((x) => x.id === id);
  if (card === undefined) return;
  S.pendingAttack = null;
  S.sheet = null;
  S.modePick = null;
  S.cancelArmed = false;
  if (S.sel.kind === 'card' && S.sel.id === id) {
    S.sel = { kind: 'none' };
    render();
    return;
  }
  if (!c.actionPhase || !cardUsable(c, id)) {
    S.detailCard = id;
    S.sheet = 'card';
    render();
    return;
  }
  S.sel = { kind: 'card', id, use: defaultUse(c, id, card.definitionId), picks: [] };
  render();
}

/**
 * V2 §5: every card goes straight to the board. Dual-mode move cards use ANY (both modes as one
 * tree; the pieces/targets the player picks decide the mode). Volley / Charge target their
 * exclusive effect directly — conversion is the separate 0 AP quick button. When only conversion
 * is legal (e.g. AP 0) the card opens the conversion panel.
 */
function defaultUse(c: Ctx, id: string, def: CardId): CardUse {
  const t = CARDS[def];
  const ex = cardCandidates(c.legal, id, 'EXCLUSIVE').length > 0;
  if (t.second === null) return 'EXCLUSIVE';
  if (isConversionCard(def)) return ex ? 'EXCLUSIVE' : 'CONVERT';
  return 'ANY';
}

function onCell(x: number, y: number) {
  if (S === null) return;
  const c = ctx();
  if (c === null) return;
  const k = posKey({ x, y });
  const u = c.at.get(k);
  const sel = S.sel;
  // ---- card declaration
  if (sel.kind === 'card' && sel.use !== null && sel.use !== 'CONVERT' && c.actionPhase) {
    if (S.modePick !== null) return; // chooser open: pick a mode or cancel
    const d = declaration(candsOf(c, sel.id, sel.use), sel.picks);
    const hit = d.next.find((n: Tok) => (n.k === 'cell' ? n.v === k : n.v === u?.id));
    if (hit !== undefined) {
      S.cancelArmed = false;
      S.sel = { ...sel, picks: [...sel.picks, hit.v] };
      advanceCard();
      return;
    }
    if (u !== undefined) {
      toast('這一步不能選這枚棋子（請點有標示的格子）', 'info');
      render();
      return;
    }
    // empty, non-target cell = cancel (an unfinished multi-step needs a second click)
    if (sel.picks.length === 0 || S.cancelArmed) {
      S.sel = { kind: 'none' };
      S.cancelArmed = false;
    } else {
      S.cancelArmed = true;
      toast('再點一次空白處（或按 Esc）取消出牌・尚未消耗 AP 與卡牌', 'info');
    }
    render();
    return;
  }
  // ---- basic actions
  if (sel.kind === 'unit' && c.actionPhase) {
    const o = unitOptions(c, sel.id);
    const mv = o.moves.find((a) => a.destination.x === x && a.destination.y === y);
    if (mv !== undefined) {
      S.pendingAttack = null;
      if (act(mv)) {
        S.sel = { kind: 'unit', id: sel.id };
        afterAction();
      }
      return;
    }
    const at = u !== undefined ? o.attacks.find((a) => a.targetId === u.id) : undefined;
    if (at !== undefined) {
      if (settings.confirmAttack) {
        S.pendingAttack = { unitId: sel.id, targetId: at.targetId };
        if (isMobile()) S.sheet = null;
        render();
      } else if (act(at)) afterAction();
      return;
    }
  }
  S.pendingAttack = null;
  if (u !== undefined) {
    S.sel = sel.kind === 'unit' && sel.id === u.id ? { kind: 'none' } : { kind: 'unit', id: u.id };
    if (u.owner !== S.viewer && isMobile()) S.sheet = 'unit';
  } else {
    S.sel = { kind: 'none' };
  }
  render();
}

// boot
{
  const r = route();
  if (r.startsWith('/s/')) startScenario(r.slice(3));
  else if (r === '/play') go('/');
  else render();
}

export {};
void (null as unknown as RevealView | PlayerView);
