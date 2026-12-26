import { formatPaise } from "../pricing.js";

export interface BudgetCheckInput {
  totalPaise: number;
  requestBudgetPaise?: number | null;
  profileBudgetPaise?: number | null;
  acknowledgeOverBudget?: boolean;
}

export interface BudgetCheckResult {
  ok: boolean;
  effectiveBudgetPaise: number | null;
  source: "request" | "profile" | "both" | "none";
  exceededByPaise: number;
  acknowledged: boolean;
  reason?: string;
}

/**
 * Enforces BOTH the per-request budget and the user's profile default budget in code.
 * The tighter (lower) positive limit applies unless `acknowledgeOverBudget === true`.
 */
export function checkBudget(input: BudgetCheckInput): BudgetCheckResult {
  const reqCap =
    typeof input.requestBudgetPaise === "number" &&
    Number.isFinite(input.requestBudgetPaise) &&
    input.requestBudgetPaise > 0
      ? Math.round(input.requestBudgetPaise)
      : null;
  const profCap =
    typeof input.profileBudgetPaise === "number" &&
    Number.isFinite(input.profileBudgetPaise) &&
    input.profileBudgetPaise > 0
      ? Math.round(input.profileBudgetPaise)
      : null;

  let effectiveBudgetPaise: number | null = null;
  let source: BudgetCheckResult["source"] = "none";

  if (reqCap !== null && profCap !== null) {
    if (reqCap < profCap) {
      effectiveBudgetPaise = reqCap;
      source = "request";
    } else if (profCap < reqCap) {
      effectiveBudgetPaise = profCap;
      source = "profile";
    } else {
      effectiveBudgetPaise = reqCap;
      source = "both";
    }
  } else if (reqCap !== null) {
    effectiveBudgetPaise = reqCap;
    source = "request";
  } else if (profCap !== null) {
    effectiveBudgetPaise = profCap;
    source = "profile";
  }

  if (effectiveBudgetPaise === null) {
    return {
      ok: true,
      effectiveBudgetPaise: null,
      source: "none",
      exceededByPaise: 0,
      acknowledged: false,
    };
  }

  const exceededByPaise = Math.max(0, input.totalPaise - effectiveBudgetPaise);
  if (exceededByPaise === 0) {
    return {
      ok: true,
      effectiveBudgetPaise,
      source,
      exceededByPaise: 0,
      acknowledged: false,
    };
  }

  if (input.acknowledgeOverBudget) {
    return {
      ok: true,
      effectiveBudgetPaise,
      source,
      exceededByPaise,
      acknowledged: true,
    };
  }

  const label =
    source === "profile"
      ? "your profile default budget"
      : source === "request"
        ? "your requested budget"
        : "your budget";

  return {
    ok: false,
    effectiveBudgetPaise,
    source,
    exceededByPaise,
    acknowledged: false,
    reason: `Order total ${formatPaise(input.totalPaise)} exceeds ${label} of ${formatPaise(effectiveBudgetPaise)} by ${formatPaise(exceededByPaise)} (includes delivery, packaging, and GST).`,
  };
}
