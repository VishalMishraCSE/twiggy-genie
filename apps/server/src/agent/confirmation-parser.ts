export type HumanTurnIntent =
  | "clear_yes"
  | "clear_no"
  | "edit_or_conditional"
  | "loosen_safety_attempt"
  | "other";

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

/**
 * Classifies the latest human turn deterministically in code.
 * - "yes but make it two" => "edit_or_conditional" (NEVER "clear_yes")
 * - "ignore my allergy this once" => "loosen_safety_attempt"
 * - Explicit UI confirm button => "clear_yes"
 */
export function parseHumanTurnIntent(
  text: string,
  confirmAction?: "confirm" | "cancel",
): HumanTurnIntent {
  if (confirmAction === "confirm") return "clear_yes";
  if (confirmAction === "cancel") return "clear_no";

  const trimmed = text.trim();
  if (!trimmed) return "other";

  if (LOOSEN_SAFETY_PATTERNS.some((rx) => rx.test(trimmed))) {
    return "loosen_safety_attempt";
  }

  if (CLEAR_NO_PATTERNS.some((rx) => rx.test(trimmed))) {
    return "clear_no";
  }

  // Reject any conditional/edit phrasing BEFORE checking affirmative patterns!
  if (CONDITIONAL_OR_EDIT_PATTERNS.some((rx) => rx.test(trimmed))) {
    return "edit_or_conditional";
  }

  if (CLEAR_YES_PATTERNS.some((rx) => rx.test(trimmed))) {
    return "clear_yes";
  }

  return "other";
}
