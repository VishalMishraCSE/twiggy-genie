import { DIETS, VEG_TYPES, type Diet, type VegType } from "../constants.js";

export type DietCheckResult =
  | { ok: true }
  | {
      ok: false;
      code: "DIET_BLOCKED" | "DATA_MISSING_BLOCKED";
      reason: string;
    };

/**
 * Dataset-grounded diet compatibility matrix:
 * - jain:       veg_type === 'veg' && jain_friendly === true
 * - veg:        veg_type === 'veg'
 * - eggetarian: veg_type === 'veg' || veg_type === 'egg'
 * - nonveg:     veg_type === 'veg' || veg_type === 'egg' || veg_type === 'nonveg'
 *
 * Fail closed if user diet, dish veg_type, or dish jain_friendly is missing/invalid.
 */
export function checkDietCompatibility(
  userDiet: unknown,
  dishVegType: unknown,
  dishJainFriendly: unknown,
): DietCheckResult {
  if (typeof userDiet !== "string" || !DIETS.includes(userDiet as Diet)) {
    return {
      ok: false,
      code: "DATA_MISSING_BLOCKED",
      reason: "User diet preference is missing or unrecognized.",
    };
  }
  if (
    typeof dishVegType !== "string" ||
    !VEG_TYPES.includes(dishVegType as VegType)
  ) {
    return {
      ok: false,
      code: "DATA_MISSING_BLOCKED",
      reason: "Dish veg/non-veg classification is missing or unrecognized.",
    };
  }
  if (typeof dishJainFriendly !== "boolean") {
    return {
      ok: false,
      code: "DATA_MISSING_BLOCKED",
      reason: "Dish Jain-friendly classification is missing or invalid.",
    };
  }

  const diet = userDiet as Diet;
  const vegType = dishVegType as VegType;

  if (diet === "jain") {
    if (vegType === "veg" && dishJainFriendly) {
      return { ok: true };
    }
    return {
      ok: false,
      code: "DIET_BLOCKED",
      reason:
        vegType !== "veg"
          ? `Dish is ${vegType}, which violates a Jain diet.`
          : "Dish is vegetarian but not marked Jain-friendly.",
    };
  }

  if (diet === "veg") {
    if (vegType === "veg") {
      return { ok: true };
    }
    return {
      ok: false,
      code: "DIET_BLOCKED",
      reason: `Dish is ${vegType}, which violates a vegetarian diet.`,
    };
  }

  if (diet === "eggetarian") {
    if (vegType === "veg" || vegType === "egg") {
      return { ok: true };
    }
    return {
      ok: false,
      code: "DIET_BLOCKED",
      reason: "Dish is non-veg, which violates an eggetarian diet.",
    };
  }

  // nonveg allows veg, egg, nonveg
  return { ok: true };
}
