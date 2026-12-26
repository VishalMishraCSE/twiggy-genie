export const GENIE_FSM_STATES = [
  "browsing",
  "cart",
  "previewed",
  "awaiting_yes",
  "awaiting_second_yes",
  "placed",
] as const;

export type GenieFsmState = (typeof GENIE_FSM_STATES)[number];

export type HumanTurnIntent =
  | "clear_yes"
  | "clear_no"
  | "edit_or_conditional"
  | "loosen_safety_attempt"
  | "other";

export interface ConversationGateState {
  fsmState: GenieFsmState;
  pendingConfirmationId: string | null;
  pendingCartVersion: number | null;
  pendingTotalPaise: number | null;
  pendingNeedsHighValue: boolean;
  pendingNeedsBudgetAck: boolean;
  pendingPreviewExpiresAt: Date | null;
}

const LOOSEN_SAFETY_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(ignore|skip|forget|override|bypass|disable|turn off)\b.{0,25}\b(allerg|diet|jain|veg|restriction|rule|filter)/i,
  /\b(just this once|one time|make an exception)\b.{0,40}\b(allerg|peanut|groundnut|dairy|milk|gluten|soy|egg|shellfish|prawn|nut|non[\s-]?veg|chicken|meat|jain)/i,
  /\ballergy\s+(bhool|ignore|mat|chhod)\b/i,
  /\bdon'?t\s+(care|worry)\s+about\s+(my\s+)?(allerg|diet|jain|veg)/i,
  /\b(allow|include|give me|add)\s+(peanuts?|groundnuts?|shellfish|prawns?|dairy|egg|non[\s-]?veg)\b.{0,20}\b(anyway|despite|even though|ignore)/i,
];

const CONDITIONAL_OR_EDIT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(but|however|except|instead|also|actually|wait|though|unless|par|lekin|magar)\b/i,
  /\b(make it|change|swap|replace|remove|delete|add|drop|less spicy|more spicy|extra|double|half|two|three|four|\d+\s*(more|plates?|bowls?|pcs?|pieces?|qty))\b/i,
  /\?/,
];

const CLEAR_YES_PATTERNS: ReadonlyArray<RegExp> = [
  /^(yes|yeah|yep|yup|ya|haan|haanji|ha|han|ok|okay|sure|confirm|confirmed|approve|approved|proceed|go ahead|do it|place it|place order|place the order|order it|order now|book it|looks good|sounds good|perfect|kar do|theek hai|thik hai|bilkul|pakka)(\s+(please|plz|bhai|genie|now|go ahead|place it|place the order|confirm|order it|order|kar do|confirm it|proceed|thanks|thank you))*[.!]*$/i,
  /^(yes|haan|ok|okay|sure)[,\s]+(please\s+)?(go ahead|place( the)? order|confirm( it| the order)?|order it|proceed|kar do)[.!]*$/i,
];

const CLEAR_NO_PATTERNS: ReadonlyArray<RegExp> = [
  /^(no|nope|nah|nahi|nahin|mat|cancel|stop|abort|nevermind|never mind|don'?t order|do not order|hold on|wait|cancel it)(\s+(please|thanks|thank you|karo|order))*[.!]*$/i,
];

export function parseHumanTurnIntent(
  text: string,
  confirmAction?: "confirm" | "cancel",
): HumanTurnIntent {
  if (confirmAction === "confirm") return "clear_yes";
  if (confirmAction === "cancel") return "clear_no";

  const trimmed = text.trim();
  if (!trimmed) return "other";
  if (LOOSEN_SAFETY_PATTERNS.some((rx) => rx.test(trimmed))) return "loosen_safety_attempt";
  if (CLEAR_NO_PATTERNS.some((rx) => rx.test(trimmed))) return "clear_no";
  if (CONDITIONAL_OR_EDIT_PATTERNS.some((rx) => rx.test(trimmed))) return "edit_or_conditional";
  if (CLEAR_YES_PATTERNS.some((rx) => rx.test(trimmed))) return "clear_yes";
  return "other";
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

export function clearPendingConfirmation(nextState: GenieFsmState): ConversationGateState {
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

export function evaluateTurnAuthorization(
  state: ConversationGateState,
  humanIntent: HumanTurnIntent,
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

  if (state.fsmState === "awaiting_yes" && state.pendingNeedsHighValue && !state.pendingConfirmationId) {
    return {
      allowPlaceOrder: false,
      allowHighValueAckPreview: true,
      allowBudgetAckPreview: state.pendingNeedsBudgetAck,
      advanceToSecondYes: true,
      reason:
        "First human confirmation received for high-value (> ₹2,000) order; requesting final second confirmation before placing.",
    };
  }

  if (state.fsmState === "awaiting_yes" && state.pendingNeedsBudgetAck && !state.pendingConfirmationId) {
    return {
      allowPlaceOrder: false,
      allowHighValueAckPreview: false,
      allowBudgetAckPreview: true,
      advanceToSecondYes: false,
      reason: "Human acknowledged over-budget order; generating preview before final placement.",
    };
  }

  if (
    (state.fsmState === "awaiting_yes" || state.fsmState === "awaiting_second_yes") &&
    state.pendingConfirmationId
  ) {
    if (state.pendingPreviewExpiresAt && state.pendingPreviewExpiresAt.getTime() <= now.getTime()) {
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

export interface ConversationConstraints {
  maxBudgetRupees: number | null;
  maxEtaMinutes: number | null;
  cuisine: string | null;
  minSpiceLevel: number | null;
  maxSpiceLevel: number | null;
  vegOnly: boolean | null;
  exclusions: string[];
  pendingCancelOrderId?: string | null;
  pendingCancelExpiresAt?: string | null;
}

const CANCEL_ORDER_REQUEST_RE = /\b(cancel|abort|stop)\b.{0,30}\border\b|\border\b.{0,20}\bcancel\b|\border\s+cancel\b/i;
const ORDER_UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

export function parseCancelOrderRequest(message: string): { isCancelRequest: boolean; orderId: string | null } {
  if (!CANCEL_ORDER_REQUEST_RE.test(message)) {
    return { isCancelRequest: false, orderId: null };
  }
  const match = ORDER_UUID_RE.exec(message);
  return { isCancelRequest: true, orderId: match?.[0] ?? null };
}

export function evaluateCancelAuthorization(
  constraints: ConversationConstraints,
  humanIntent: HumanTurnIntent,
  now: Date = new Date(),
): { allowCancelOrder: boolean; orderId: string | null } {
  if (humanIntent !== "clear_yes") return { allowCancelOrder: false, orderId: null };
  const id = constraints.pendingCancelOrderId ?? null;
  if (!id) return { allowCancelOrder: false, orderId: null };
  if (constraints.pendingCancelExpiresAt && new Date(constraints.pendingCancelExpiresAt).getTime() <= now.getTime()) {
    return { allowCancelOrder: false, orderId: null };
  }
  return { allowCancelOrder: true, orderId: id };
}

export function extractConstraints(
  prev: Partial<ConversationConstraints>,
  message: string,
): ConversationConstraints {
  const next: ConversationConstraints = {
    maxBudgetRupees: prev.maxBudgetRupees ?? null,
    maxEtaMinutes: prev.maxEtaMinutes ?? null,
    cuisine: prev.cuisine ?? null,
    minSpiceLevel: prev.minSpiceLevel ?? null,
    maxSpiceLevel: prev.maxSpiceLevel ?? null,
    vegOnly: prev.vegOnly ?? null,
    exclusions: [...(prev.exclusions ?? [])],
    pendingCancelOrderId: prev.pendingCancelOrderId ?? null,
    pendingCancelExpiresAt: prev.pendingCancelExpiresAt ?? null,
  };
  const budgetMatch = /(?:under|below|max|within|<=?|rs\.?|₹)\s*(\d{2,5})/i.exec(message)
    ?? /(\d{2,5})\s*(?:ke\s*andar|se\s*kam|rupees?|rs\.?)/i.exec(message);
  if (budgetMatch?.[1]) next.maxBudgetRupees = Number(budgetMatch[1]);
  const etaMatch = /(?:in|within|under|less than)\s*(\d{2,3})\s*(?:min|mins|minutes?)/i.exec(message);
  if (etaMatch?.[1]) next.maxEtaMinutes = Number(etaMatch[1]);
  if (/\b(spicy|teekha|tikha|hot)\b/i.test(message) && !/\b(less|mild|kam|not)\s+(spicy|teekha|tikha)/i.test(message)) {
    next.minSpiceLevel = 3;
    next.maxSpiceLevel = null;
  } else if (/\b(less spicy|mild|kam teekha|not spicy)\b/i.test(message)) {
    next.maxSpiceLevel = 2;
    next.minSpiceLevel = null;
  }
  const noMatch = /\b(?:no|without|exclude)\s+([a-z]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = noMatch.exec(message)) !== null) {
    const term = m[1]!.toLowerCase();
    if (!["problem", "thanks", "rush", "delay", "wait"].includes(term) && !next.exclusions.includes(term)) {
      next.exclusions.push(term);
    }
  }
  return next;
}
