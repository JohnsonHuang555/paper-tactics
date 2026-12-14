import { describe, expect, it } from 'vitest';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { projectEventV2 } from '../../../src/game/v2/domain/event';
import { applyActionV2, applyTimeoutV2, createBattleV2 } from '../../../src/game/v2/engine/apply';
import { projectPendingChoiceV2 } from '../../../src/game/v2/engine/scout';
import { cardConservationIssues, validateStateV2 } from '../../../src/game/v2/engine/validate';
import { enumerateLegalPlaysV2 } from '../../../src/game/v2/legal/enumerate';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  apply,
  arrange,
  handCard,
  kingsAt,
  must,
  play,
  reject,
  standardSetup,
  withAP,
  withUnits,
} from './helpers';

function scene(): GameStateV2 {
  const result = createBattleV2(R, standardSetup(), {
    deck: { id: 'SCOUT_TEST', cards: { SCOUT: 3, GALLOP: 3, ATTACK: 24 } },
  });
  if (!result.ok) throw new Error(result.error.message);
  const s = arrange(result.state, 0, {
    hand: ['SCOUT', 'ATTACK'],
    deckTop: ['GALLOP', 'ATTACK', 'ATTACK'],
  });
  return withAP(s, 0, 3);
}

const scout = (s: GameStateV2) => apply(s, play(s, 0, 'SCOUT', {}));

function choose(s: GameStateV2, id: string) {
  return {
    type: 'CHOOSE_CARD',
    seat: 0,
    choiceId: must(s.pendingChoice).choiceId,
    cardInstanceId: id,
    expectedStateVersion: s.stateVersion,
  };
}

describe('V2-C.3b SCOUT', () => {
  it('pays once, looks at the top three and completes in two versioned transactions', () => {
    const s = scene();
    const source = handCard(s, 0, 'SCOUT');
    const pending = scout(s);
    const choice = must(pending.pendingChoice);
    expect(pending.turn.phase).toBe('CARD_CHOICE');
    expect(choice.options).toEqual(s.players[0].deck.slice(0, 3));
    expect(pending.players[0].currentAP).toBe(2);
    expect(pending.players[0].discardPile.at(-1)).toEqual(source);
    expect(pending.stateVersion).toBe(s.stateVersion + 1);
    expect(validateStateV2(pending, R, 30)).toEqual([]);
    expect(cardConservationIssues(s, pending)).toEqual([]);
    const picked = must(choice.options[1]);
    const done = apply(pending, choose(pending, picked.id));
    expect(done.stateVersion).toBe(pending.stateVersion + 1);
    expect(done.turn.phase).toBe('ACTION');
    expect(done.pendingChoice).toBeNull();
    expect(done.players[0].hand.at(-1)).toEqual(picked);
    expect(done.players[0].deck.slice(-2)).toEqual([choice.options[0], choice.options[2]]);
    expect(done.players[0].currentAP).toBe(2);
    expect(done.players[0].rngState).toBe(s.players[0].rngState);
    expect(cardConservationIssues(s, done)).toEqual([]);
  });

  it('looks at only one or two remaining cards, without replenishing the deck', () => {
    for (const deckOnly of [['ATTACK'], ['ATTACK', 'GALLOP']] as const) {
      const s = arrange(scene(), 0, { hand: ['SCOUT'], deckOnly: [...deckOnly] });
      const pending = scout(s);
      expect(must(pending.pendingChoice).options).toEqual(s.players[0].deck);
      expect(pending.players[0].rngState).toBe(s.players[0].rngState);
    }
  });

  it('shuffles an empty deck without including the resolving source card', () => {
    const s = arrange(scene(), 0, { hand: ['SCOUT'], deckOnly: [] });
    const source = handCard(s, 0, 'SCOUT');
    const pending = scout(s);
    const options = must(pending.pendingChoice).options;
    expect(options).toHaveLength(3);
    expect(options.some((c) => c.id === source.id)).toBe(false);
    expect(pending.players[0].discardPile).toEqual([source]);
    expect(cardConservationIssues(s, pending)).toEqual([]);
    expect(scout(s)).toEqual(pending);
  });

  it('shows invalid options to the owner but does not permit selecting them', () => {
    const s = withUnits(scene(), kingsAt());
    const pending = scout(s);
    const choice = must(pending.pendingChoice);
    const invalid = must(choice.options[0]);
    expect(invalid.definitionId).toBe('GALLOP');
    expect(choice.selectable).not.toContain(invalid.id);
    expect(reject(pending, choose(pending, invalid.id))).toBe('CARD_NOT_SELECTABLE');
    expect(projectPendingChoiceV2(pending, 0)).toEqual(choice);
    expect(projectPendingChoiceV2(pending, 1)).toBeNull();
    expect(projectPendingChoiceV2(pending, 'SPECTATOR')).toBeNull();
  });

  it('returns all invalid options in original order and does not open a choice', () => {
    const s = withUnits(
      arrange(scene(), 0, { hand: ['SCOUT'], deckTop: ['GALLOP', 'GALLOP', 'GALLOP'] }),
      kingsAt(),
    );
    const done = scout(s);
    expect(done.pendingChoice).toBeNull();
    expect(done.players[0].deck).toEqual([
      ...s.players[0].deck.slice(3),
      ...s.players[0].deck.slice(0, 3),
    ]);
    expect(done.players[0].hand).toEqual([]);
    expect(cardConservationIssues(s, done)).toEqual([]);
  });

  it('rejects other plays, manual end turn, foreign, stale and duplicate choices', () => {
    const pending = scout(scene());
    const id = must(must(pending.pendingChoice).selectable[0]);
    const action = choose(pending, id);
    expect(reject(pending, { type: 'END_TURN', seat: 0 })).toBe('CHOICE_PENDING');
    expect(reject(pending, play(pending, 0, 'ATTACK', {}))).toBe('CHOICE_PENDING');
    expect(reject(pending, { ...action, seat: 1 })).toBe('NOT_YOUR_TURN');
    expect(reject(pending, { ...action, choiceId: 'old' })).toBe('STALE_CHOICE');
    expect(enumerateLegalPlaysV2(pending, R, 0)).toEqual([]);
    const done = apply(pending, action);
    expect(reject(done, action)).toBe('STALE_STATE_VERSION');
  });

  it('timeout takes the first valid option and ends the turn without AFK', () => {
    const s = withUnits(scene(), kingsAt());
    const pending = scout(s);
    const choice = must(pending.pendingChoice);
    const first = must(choice.selectable[0]);
    const r = applyTimeoutV2(pending, R, {
      type: 'TIMEOUT',
      seat: 0,
      matchId: pending.matchId,
      turnNumber: pending.turn.turnNumber,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.pendingChoice).toBeNull();
    expect(r.state.turn.activeSeat).toBe(1);
    expect(r.state.players[0].hand.at(-1)?.id).toBe(first);
    expect(r.state.players[0].consecutiveAfkTimeouts).toBe(0);
    expect(cardConservationIssues(s, r.state)).toEqual([]);
  });

  it('either seat can surrender; all options return without revealing any chosen card', () => {
    for (const seat of [0, 1] as const) {
      const pending = scout(scene());
      const choice = must(pending.pendingChoice);
      const done = apply(pending, { type: 'SURRENDER', seat });
      expect(done.pendingChoice).toBeNull();
      expect(done.players[0].deck.slice(-3)).toEqual(choice.options);
      expect(done.result).toEqual({ kind: 'WIN', winner: seat === 0 ? 1 : 0, reason: 'SURRENDER' });
      expect(cardConservationIssues(pending, done)).toEqual([]);
    }
  });

  it('preview reads only public counts and chosen card events redact private contents', () => {
    const s = scene();
    const player = {
      ...s.players[0],
      deck: new Proxy(s.players[0].deck, {
        get(target, key) {
          if (key === 'length') return target.length;
          throw new Error('hidden deck access');
        },
      }),
    };
    const hidden: GameStateV2 = { ...s, players: [player, s.players[1]] };
    expect(previewPlayV2(hidden, R, play(hidden, 0, 'SCOUT', {}))).toMatchObject({
      kind: 'HIDDEN',
      looked: 3,
      mayEnterChoice: true,
      handDelta: { min: -1, max: 0 },
    });
    const card = must(s.players[0].deck[0]);
    const event = { type: 'CARD_TAKEN', seat: 0, card } as const;
    expect(projectEventV2(event, 0)).toEqual(event);
    expect(projectEventV2(event, 1)).toEqual({ type: 'CARD_TAKEN', seat: 0 });
    expect(projectEventV2(event, 'SPECTATOR')).toEqual({ type: 'CARD_TAKEN', seat: 0 });
  });
});
