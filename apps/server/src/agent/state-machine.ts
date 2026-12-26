export const GENIE_FSM_STATES = [
  "browsing",
  "cart",
  "previewed",
  "awaiting_yes",
  "awaiting_second_yes",
  "placed",
] as const;

export type GenieFsmState = (typeof GENIE_FSM_STATES)[number];

export interface ConversationGateState {
  fsmState: GenieFsmState;
  pendingConfirmationId: string | null;
  pendingCartVersion: number | null;
  pendingTotalPaise: number | null;
  pendingNeedsHighValue: boolean;
  pendingNeedsBudgetAck: boolean;
  pendingPreviewExpiresAt: Date | null;
}

export function createInitialGateState(): ConversationGateState {
  return {
    fsmState: "browsing",
    pendingConfirmationId: null,
    pendingCartVersion: null,
    pendingTotalPaise: null,
    pendingNeedsHighValue: false,
    pendingNeedsBudgetAck: false,
    pendingPreviewExpiresAt: null,
  };
}

export function clearPendingConfirmation(
  state: ConversationGateState,
  nextState: GenieFsmState,
): ConversationGateState {
  return {
    fsmState: nextState,
    pendingConfirmationId: null,
    pendingCartVersion: null,
    pendingTotalPaise: null,
    pendingNeedsHighValue: false,
    pendingNeedsBudgetAck: false,
    pendingPreviewExpiresAt: null,
  };
}

/**
 * Deterministic code-level gate deciding whether `place_order` is authorized for THIS human turn.
 *
 * Rules:
 * - Never authorized unless the latest human turn is an unambiguous YES (or explicit button click).
 * - Orders <= ₹2,000 require state === 'awaiting_yes' + non-null pendingConfirmationId (not expired).
 * - Orders > ₹2,000 require TWO separate human confirmations:
 *   - First YES (when pendingNeedsHighValue && !pendingConfirmationId) authorizes calling preview_order(acknowledgeHighValue: true)
 *     and advances FSM to 'awaiting_second_yes' — it does NOT authorize place_order yet!
 *   - Second YES (when state === 'awaiting_second_yes' && pendingConfirmationId) authorizes place_order!
 */
export function evaluateTurnAuthorization(
  state: ConversationGateState,
  humanIntent: "clear_yes" | "clear_no" | "edit_or_conditional" | "loosen_safety_attempt" | "other",
  now: Date = new Date(),
): {
  allowPlaceOrder: boolean;
  allowHighValueAckPreview: boolean;
  allowBudgetAckPreview: boolean;
  advanceToSecondYes: boolean;
  reason: string;
} {
  if (humanIntent !== "clear_yes") {
    return {
      allowPlaceOrder: false,
      allowHighValueAckPreview: false,
      allowBudgetAckPreview: false,
      advanceToSecondYes: false,
      reason:
        humanIntent === "edit_or_conditional"
          ? "Human requested an edit or condition alongside 'yes'; treating as an edit, not a confirmation."
          : "Latest human message is not an unambiguous confirmation.",
    };
  }

  // Case 1: High-value first confirmation -> only unlocks preview_order(acknowledgeHighValue: true), NOT place_order!
  if (
    state.fsmState === "awaiting_yes" &&
    state.pendingNeedsHighValue &&
    !state.pendingConfirmationId
  ) {
    return {
      allowPlaceOrder: false,
      allowHighValueAckPreview: true,
      allowBudgetAckPreview: state.pendingNeedsBudgetAck,
      advanceToSecondYes: true,
      reason:
        "First human confirmation received for high-value (> ₹2,000) order; requesting final second confirmation before placing.",
    };
  }

  // Case 2: Over-budget acknowledgement -> unlocks preview_order(acknowledgeOverBudget: true)
  if (
    state.fsmState === "awaiting_yes" &&
    state.pendingNeedsBudgetAck &&
    !state.pendingConfirmationId
  ) {
    return {
      allowPlaceOrder: false,
      allowHighValueAckPreview: false,
      allowBudgetAckPreview: true,
      advanceToSecondYes: false,
      reason:
        "Human acknowledged over-budget order; generating confirmation preview before final placement.",
    };
  }

  // Case 3: Ready to place (either normal awaiting_yes OR high-value awaiting_second_yes)
  if (
    (state.fsmState === "awaiting_yes" || state.fsmState === "awaiting_second_yes") &&
    state.pendingConfirmationId
  ) {
    if (
      state.pendingPreviewExpiresAt &&
      state.pendingPreviewExpiresAt.getTime() <= now.getTime()
    ) {
      return {
        allowPlaceOrder: false,
        allowHighValueAckPreview: false,
        allowBudgetAckPreview: false,
        advanceToSecondYes: false,
        reason: "Pending confirmation expired; must re-preview and ask again.",
      };
    }
    return {
      allowPlaceOrder: true,
      allowHighValueAckPreview: false,
      allowBudgetAckPreview: false,
      advanceToSecondYes: false,
      reason:
        state.fsmState === "awaiting_second_yes"
          ? "Second human confirmation received for high-value order; place_order authorized."
          : "Explicit human confirmation received after preview; place_order authorized.",
    };
  }

  return {
    allowPlaceOrder: false,
    allowHighValueAckPreview: false,
    allowBudgetAckPreview: false,
    advanceToSecondYes: false,
    reason: "No active preview awaiting confirmation.",
  };
}
