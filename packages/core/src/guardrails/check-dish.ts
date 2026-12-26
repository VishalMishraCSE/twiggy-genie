import { ALLERGEN_SAFETY_DISCLAIMER, type Diet } from "../constants.js";
import type { TwiggyErrorCode } from "../errors.js";
import { findAllergenConflicts, parseAllergensFailClosed } from "./allergens.js";
import { checkDietCompatibility } from "./diet.js";

export interface UserGuardrailProfile {
  diet: Diet | string | null | undefined;
  allergens: ReadonlyArray<string> | null | undefined;
  defaultBudgetPaise?: number | null;
}

export interface DishGuardrailInput {
  id: string;
  name?: string | null;
  vegType: string | null | undefined;
  jainFriendly: boolean | null | undefined;
  allergens: unknown;
  pricePaise?: number | null;
  spiceLevel?: number | null;
}

export interface DishCheckItem {
  rule: "data_integrity" | "diet" | "allergens";
  passed: boolean;
  message: string;
}

export interface CheckDishResult {
  allowed: boolean;
  code: Extract<
    TwiggyErrorCode,
    "ALLERGEN_BLOCKED" | "DIET_BLOCKED" | "DATA_MISSING_BLOCKED"
  > | null;
  blockingReasons: string[];
  conflictingAllergens: string[];
  normalizedDishAllergens: string[];
  checks: DishCheckItem[];
  disclaimer: string;
}

/**
 * SINGLE authoritative dish guardrail reused by search, add_to_cart, preview_order,
 * place_order, Meal Solver (S2), Group Order (S1), and Safety Receipt (S3).
 *
 * Fail-closed contract:
 * - Missing/unreadable dish allergens, veg_type, jain_friendly, or user diet/allergens => BLOCKED.
 * - Any overlapping normalized allergen (incl. synonyms like groundnut -> peanut) => BLOCKED.
 * - Diet incompatibility (jain, veg, eggetarian) => BLOCKED.
 * - Missing/invalid price when provided as null/NaN/negative => BLOCKED.
 */
export function checkDish(
  user: UserGuardrailProfile | null | undefined,
  dish: DishGuardrailInput | null | undefined,
): CheckDishResult {
  const checks: DishCheckItem[] = [];
  const blockingReasons: string[] = [];

  if (!user || !dish) {
    const reason = "Missing user profile or dish data; dish blocked for safety.";
    return {
      allowed: false,
      code: "DATA_MISSING_BLOCKED",
      blockingReasons: [reason],
      conflictingAllergens: [],
      normalizedDishAllergens: [],
      checks: [{ rule: "data_integrity", passed: false, message: reason }],
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    };
  }

  // 1. Fail-closed parse of user & dish allergens
  const parsedUserAllergens = parseAllergensFailClosed(user.allergens);
  if (!parsedUserAllergens.ok) {
    const reason = `User allergen profile unreadable: ${parsedUserAllergens.reason}`;
    return {
      allowed: false,
      code: "DATA_MISSING_BLOCKED",
      blockingReasons: [reason],
      conflictingAllergens: [],
      normalizedDishAllergens: [],
      checks: [{ rule: "data_integrity", passed: false, message: reason }],
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    };
  }

  const parsedDishAllergens = parseAllergensFailClosed(dish.allergens);
  if (!parsedDishAllergens.ok) {
    const reason = `Dish allergen data missing/unreadable: ${parsedDishAllergens.reason}`;
    return {
      allowed: false,
      code: "DATA_MISSING_BLOCKED",
      blockingReasons: [reason],
      conflictingAllergens: [],
      normalizedDishAllergens: [],
      checks: [{ rule: "data_integrity", passed: false, message: reason }],
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    };
  }

  if (
    dish.pricePaise !== undefined &&
    (dish.pricePaise === null ||
      !Number.isInteger(dish.pricePaise) ||
      dish.pricePaise < 0)
  ) {
    const reason = "Dish price metadata is missing or invalid.";
    return {
      allowed: false,
      code: "DATA_MISSING_BLOCKED",
      blockingReasons: [reason],
      conflictingAllergens: [],
      normalizedDishAllergens: parsedDishAllergens.allergens,
      checks: [{ rule: "data_integrity", passed: false, message: reason }],
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    };
  }

  checks.push({
    rule: "data_integrity",
    passed: true,
    message: "Diet and allergen metadata present and valid.",
  });

  // 2. Diet compatibility check
  const dietResult = checkDietCompatibility(
    user.diet,
    dish.vegType,
    dish.jainFriendly,
  );
  if (!dietResult.ok) {
    checks.push({
      rule: "diet",
      passed: false,
      message: dietResult.reason,
    });
    blockingReasons.push(dietResult.reason);
  } else {
    checks.push({
      rule: "diet",
      passed: true,
      message: `Matches ${user.diet} diet.`,
    });
  }

  // 3. Allergen overlap check (synonyms already normalized; veg_type === 'egg' implies 'egg')
  const conflicts = findAllergenConflicts(
    parsedUserAllergens.allergens,
    parsedDishAllergens.allergens,
    typeof dish.vegType === "string" ? dish.vegType : undefined,
  );
  if (conflicts.length > 0) {
    const msg = `Contains restricted allergen(s): ${conflicts.join(", ")}.`;
    checks.push({
      rule: "allergens",
      passed: false,
      message: msg,
    });
    blockingReasons.push(msg);
  } else {
    checks.push({
      rule: "allergens",
      passed: true,
      message:
        parsedUserAllergens.allergens.length > 0
          ? `No listed overlap with: ${parsedUserAllergens.allergens.join(", ")}.`
          : "No allergen restrictions configured.",
    });
  }

  if (blockingReasons.length === 0) {
    return {
      allowed: true,
      code: null,
      blockingReasons: [],
      conflictingAllergens: [],
      normalizedDishAllergens: parsedDishAllergens.allergens,
      checks,
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    };
  }

  // Prioritize DATA_MISSING_BLOCKED > ALLERGEN_BLOCKED > DIET_BLOCKED
  let code: CheckDishResult["code"] = "DIET_BLOCKED";
  if (!dietResult.ok && dietResult.code === "DATA_MISSING_BLOCKED") {
    code = "DATA_MISSING_BLOCKED";
  } else if (conflicts.length > 0) {
    code = "ALLERGEN_BLOCKED";
  }

  return {
    allowed: false,
    code,
    blockingReasons,
    conflictingAllergens: conflicts,
    normalizedDishAllergens: parsedDishAllergens.allergens,
    checks,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}
