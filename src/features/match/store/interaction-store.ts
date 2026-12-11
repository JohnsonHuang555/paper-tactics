/**
 * Interaction Store (Phase 3A contract) — what the local player has picked but NOT submitted:
 * selected unit / card / mode, the card choice prefix, the legal next choices the runtime
 * returned for it, and the interaction phase. Legality always comes from the runtime
 * (getLegalActions / getNextCardChoices); this store never decides a rule. It is reset
 * whenever the view version changes, so a selection can never outlive the state it was made in.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CardChoice } from '../../../game/cards/legal-card-actions';
import type { CardMode } from '../../../game/domain/card';
import type { ViewerKey } from '../runtime/runtime-types';

/**
 * Phase 3B.1 F01: the view identity + client action id captured when the operation STARTED.
 * Submissions of this selection use it (never the identity current at submit time).
 */
export interface SelectionOrigin {
  readonly eventStream: string | null;
  readonly viewer: ViewerKey;
  readonly viewVersion: string | null;
  readonly clientActionId: string;
}

export type InteractionPhase =
  'IDLE' | 'UNIT_SELECTED' | 'CARD_SELECTED' | 'TARGETING' | 'CHOOSING_EFFECT' | 'SUBMITTING';

export interface InteractionState {
  readonly phase: InteractionPhase;
  /** viewVersion the selection belongs to. */
  readonly viewVersion: string;
  readonly selectedUnitId: string | null;
  readonly selectedCardId: string | null;
  /** null while both modes are still possible (V2.1 board-first flow). */
  readonly selectedMode: CardMode | null;
  readonly pendingChoices: readonly CardChoice[];
  readonly legalChoices: readonly CardChoice[];
  readonly canFinish: boolean;
  /** Identity of the operation in progress (null when nothing is selected). */
  readonly origin: SelectionOrigin | null;
}

export interface InteractionActions {
  selectUnit(unitId: string, viewVersion: string, origin?: SelectionOrigin): void;
  selectCard(
    cardId: string,
    mode: CardMode | null,
    viewVersion: string,
    origin?: SelectionOrigin,
  ): void;
  /** Store the runtime's answer for the current prefix. */
  setLegalChoices(choices: readonly CardChoice[], canFinish: boolean): void;
  pushChoice(choice: CardChoice): void;
  popChoice(): void;
  setPhase(phase: InteractionPhase): void;
  /** Clear everything (cancel / after submit / view changed). */
  clear(viewVersion?: string): void;
  /** Clear when the runtime view moved on (stale selection). */
  syncViewVersion(viewVersion: string): void;
}

export type InteractionStore = StoreApi<InteractionState & InteractionActions>;

const EMPTY = {
  phase: 'IDLE' as InteractionPhase,
  selectedUnitId: null,
  selectedCardId: null,
  selectedMode: null,
  pendingChoices: [],
  legalChoices: [],
  canFinish: false,
  origin: null,
};

export function createInteractionStore(): InteractionStore {
  return createStore<InteractionState & InteractionActions>()((set, get) => ({
    ...EMPTY,
    viewVersion: 'none',
    selectUnit: (unitId, viewVersion, origin) => {
      set({
        ...EMPTY,
        phase: 'UNIT_SELECTED',
        selectedUnitId: unitId,
        viewVersion,
        origin: origin ?? null,
      });
    },
    selectCard: (cardId, mode, viewVersion, origin) => {
      set({
        ...EMPTY,
        phase: 'CARD_SELECTED',
        selectedCardId: cardId,
        selectedMode: mode,
        viewVersion,
        origin: origin ?? null,
      });
    },
    setLegalChoices: (choices, canFinish) => {
      set({ legalChoices: choices, canFinish });
    },
    pushChoice: (choice) => {
      set({ pendingChoices: [...get().pendingChoices, choice], phase: 'TARGETING' });
    },
    popChoice: () => {
      const p = get().pendingChoices.slice(0, -1);
      set({ pendingChoices: p, phase: p.length === 0 ? 'CARD_SELECTED' : 'TARGETING' });
    },
    setPhase: (phase) => {
      set({ phase });
    },
    clear: (viewVersion) => {
      set({ ...EMPTY, viewVersion: viewVersion ?? get().viewVersion });
    },
    syncViewVersion: (viewVersion) => {
      if (get().viewVersion !== viewVersion) set({ ...EMPTY, viewVersion });
    },
  }));
}
