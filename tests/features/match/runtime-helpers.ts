/** Phase 3A runtime test helpers (TEST-ONLY). */
import type { MatchAction } from '../../../src/game/domain/action';
import type { Seat } from '../../../src/game/domain/unit';
import type { BattleView, PlayerView } from '../../../src/game/view/player-view';
import type {
  AiDecisionRequest,
  AiDecisionResponse,
  AiRunner,
} from '../../../src/features/match/runtime/ai-runner';
import { decide } from '../../../src/features/match/runtime/ai-runner';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import type { SubmitResult } from '../../../src/features/match/runtime/runtime-types';

export const SEEDS = { match: 20261211, ai: 777 } as const;

/** Deterministic entropy (uint32 sequence). */
export function counterEntropy(start = 1): () => number {
  let n = start;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n;
  };
}

/** AI runner that holds requests until the test answers them (stale-result tests). */
export class ManualAiRunner implements AiRunner {
  readonly requests: { req: AiDecisionRequest; done: (r: AiDecisionResponse) => void }[] = [];
  readonly cancelled: number[] = [];
  disposed = false;
  request(req: AiDecisionRequest, onResult: (res: AiDecisionResponse) => void): void {
    this.requests.push({ req, done: onResult });
  }
  cancel(requestId: number): void {
    this.cancelled.push(requestId);
  }
  dispose(): void {
    this.disposed = true;
  }
  private answered = 0;
  /** Answer request `i` with the real AI decision (even if it was cancelled — tests staleness). */
  answer(i: number): void {
    const r = this.requests[i];
    if (r === undefined) throw new Error(`no request ${i}`);
    this.answered = Math.max(this.answered, i + 1);
    r.done(decide(r.req));
  }
  /** Answer request `i` with an arbitrary action (a misbehaving AI). */
  respond(i: number, action: unknown): void {
    const r = this.requests[i];
    if (r === undefined) throw new Error(`no request ${i}`);
    this.answered = Math.max(this.answered, i + 1);
    r.done({
      requestId: r.req.requestId,
      ok: true,
      action: action as never,
      nextRandomState: r.req.randomState,
    });
  }
  /** Answer every not-yet-answered request (newly created ones too) until the AI is idle. */
  drain(limit = 500): void {
    for (let n = 0; this.answered < this.requests.length && n < limit; n += 1)
      this.answer(this.answered);
  }
  /** Index of the newest request. */
  get last(): number {
    return this.requests.length - 1;
  }
}

export function setup(opts: { aiDelayMs?: number; aiRunner?: AiRunner; dev?: boolean } = {}) {
  const time = new ManualTimeSource(1_000);
  const ctrl = new LocalMatchController({
    time,
    entropy: counterEntropy(),
    ...(opts.aiRunner === undefined ? {} : { aiRunner: opts.aiRunner }),
    aiDelayMs: opts.aiDelayMs ?? 0,
    devDiagnostics: opts.dev ?? false,
  });
  return { time, ctrl };
}

export function expectOk(r: SubmitResult): void {
  if (r.status !== 'ACCEPTED') throw new Error(`submit not accepted: ${JSON.stringify(r)}`);
}

export const isBattle = (v: PlayerView | null): v is BattleView =>
  v !== null && (v.phase === 'BATTLE' || v.phase === 'FINISHED');

/** Human seat deploys with a preset and locks. */
export function deploy(ctrl: LocalMatchController, seat: Seat, preset = 'BALANCED'): void {
  expectOk(ctrl.submitAction(seat, { type: 'APPLY_FORMATION_PRESET', seat, presetId: preset }));
  expectOk(ctrl.submitAction(seat, { type: 'LOCK_DEPLOYMENT', seat }));
}

/** Hot-seat match taken into BATTLE (both deployed, reveal passed). */
export function hotSeatBattle(turnTime: unknown = { kind: 'SECONDS', seconds: 45 }) {
  const t = setup();
  const r = t.ctrl.startMatch({ mode: 'HOT_SEAT', turnTime, seeds: SEEDS });
  if (!r.ok) throw new Error(r.issues.join('; '));
  deploy(t.ctrl, 0);
  deploy(t.ctrl, 1, 'DEFENSIVE');
  t.time.advance(3_000); // reveal
  return t;
}

export const activeSeat = (ctrl: LocalMatchController): Seat => {
  const v = ctrl.getSnapshot(0).view;
  if (!isBattle(v)) throw new Error('not in battle');
  return v.turn.activeSeat;
};

/** Deep list of object keys (privacy scans). */
export function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v !== null && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  return out;
}

export const firstOf = (legal: readonly MatchAction[], type: MatchAction['type']): MatchAction => {
  const a = legal.find((x) => x.type === type);
  if (a === undefined) throw new Error(`no legal ${type}`);
  return a;
};
