import { ALLERGEN_SAFETY_DISCLAIMER, type Diet } from "../constants.js";
import { checkBudget } from "../guardrails/budget.js";
import { checkDish, type DishCheckItem, type DishGuardrailInput } from "../guardrails/check-dish.js";
import { isRestaurantOpen } from "../hours.js";
import { formatPaise } from "../pricing.js";

export interface SafetyReceiptLine {
  dishId: string;
  dishName: string;
  quantity: number;
  lineTotalPaise: number;
  allowed: boolean;
  blockingCode: string | null;
  checks: Array<{
    rule: "data_integrity" | "diet" | "allergens" | "open" | "eta" | "budget";
    passed: boolean;
    message: string;
  }>;
  disclaimer: string;
}

/**
 * S3: Safety Receipt & "Why not this dish?" evaluator.
 * Reuses packages/core checkDish, isRestaurantOpen, and checkBudget verbatim.
 * Never claims food is "guaranteed safe".
 */
export function buildSafetyReceiptLine(params: {
  user: { diet: Diet | string; allergens: string[]; defaultBudgetPaise?: number | null };
  dish: DishGuardrailInput & { name: string; pricePaise: number };
  restaurant: { isOpen: boolean; openHours: string; name: string };
  quantity: number;
  etaMinutes: number;
  maxEtaMinutes?: number | null;
  orderTotalPaise: number;
  requestBudgetPaise?: number | null;
  now?: Date;
}): SafetyReceiptLine {
  const dishCheck = checkDish(params.user, params.dish);
  const openNow = isRestaurantOpen(params.restaurant, params.now ?? new Date());
  const etaOk =
    params.maxEtaMinutes === undefined ||
    params.maxEtaMinutes === null ||
    params.etaMinutes <= params.maxEtaMinutes;
  const budgetRes = checkBudget({
    totalPaise: params.orderTotalPaise,
    requestBudgetPaise: params.requestBudgetPaise,
    profileBudgetPaise: params.user.defaultBudgetPaise,
  });

  const checks: SafetyReceiptLine["checks"] = [
    ...dishCheck.checks.map((c: DishCheckItem) => ({ ...c })),
    {
      rule: "open",
      passed: openNow,
      message: openNow
        ? `${params.restaurant.name} is open right now (${params.restaurant.openHours} IST).`
        : `${params.restaurant.name} is currently closed (${params.restaurant.openHours} IST).`,
    },
    {
      rule: "eta",
      passed: etaOk,
      message: etaOk
        ? `Estimated delivery ~${params.etaMinutes} min.`
        : `Estimated delivery ${params.etaMinutes} min exceeds max ${params.maxEtaMinutes} min.`,
    },
    {
      rule: "budget",
      passed: budgetRes.ok,
      message: budgetRes.ok
        ? budgetRes.effectiveBudgetPaise !== null
          ? `Order total ${formatPaise(params.orderTotalPaise)} is within ${formatPaise(budgetRes.effectiveBudgetPaise)} budget.`
          : `Order total ${formatPaise(params.orderTotalPaise)} (no budget cap set).`
        : budgetRes.reason ?? "Exceeds budget.",
    },
  ];

  const firstFailCode = !dishCheck.allowed
    ? dishCheck.code
    : !openNow
      ? "RESTAURANT_CLOSED"
      : !budgetRes.ok
        ? "BUDGET_EXCEEDED"
        : !etaOk
          ? "ETA_EXCEEDED"
          : null;

  return {
    dishId: params.dish.id,
    dishName: params.dish.name,
    quantity: params.quantity,
    lineTotalPaise: params.dish.pricePaise * params.quantity,
    allowed: dishCheck.allowed && openNow,
    blockingCode: firstFailCode,
    checks,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}
