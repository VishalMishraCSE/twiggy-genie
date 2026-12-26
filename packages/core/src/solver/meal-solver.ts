import { ALLERGEN_SAFETY_DISCLAIMER, type Diet } from "../constants.js";
import { calculateTravelMinutes, type EtaOptions, type GeoPoint } from "../eta.js";
import { checkDish } from "../guardrails/check-dish.js";
import { isRestaurantOpen } from "../hours.js";
import { calculateOrderPricing, formatPaise, type OrderPricingBreakdown } from "../pricing.js";
import { computeExactGroupSplit, type GroupParticipantSplit } from "../group/split.js";

export interface DinerRequirement {
  id: string;
  label: string;
  diet: Diet;
  allergens: string[];
  spendingCapPaise?: number | null;
}

export interface SolverRestaurantInput {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
}

export interface SolverDishInput {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  prepMinutes: number;
  rating: number;
}

export interface SolvedMealCart {
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  rating: number;
  etaMinutes: number;
  assignments: Array<{
    dinerId: string;
    dinerLabel: string;
    dishId: string;
    dishName: string;
    vegType: string;
    jainFriendly: boolean;
    pricePaise: number;
  }>;
  pricing: OrderPricingBreakdown;
  perPersonSplits: GroupParticipantSplit[];
  disclaimer: string;
}

export interface MealSolverResult {
  feasible: boolean;
  solutions: SolvedMealCart[];
  blockingConstraint: string | null;
  solverLatencyMs: number;
}

/**
 * S2 Meal Solver & S1 "Feed all of us" deterministic single-restaurant solver.
 *
 * Guarantees:
 * - Every diner's assigned dish passes checkDish(diner, dish) in code.
 * - Budget means FINAL PAYABLE TOTAL (subtotal + delivery + packaging + 5% GST) <= maxBudgetPaise.
 * - Restaurant is open in Asia/Kolkata (injectable clock) and ETA <= maxEtaMinutes.
 * - Returns up to `maxSolutions` (default 3) distinct carts ranked by rating & value.
 * - When impossible, names the EXACT constraint that failed.
 */
export function solveGroupMeal(params: {
  diners: ReadonlyArray<DinerRequirement>;
  restaurants: ReadonlyArray<SolverRestaurantInput>;
  dishesByRestaurant: ReadonlyMap<string, ReadonlyArray<SolverDishInput>>;
  userLocation: GeoPoint;
  maxBudgetPaise?: number | null;
  maxEtaMinutes?: number | null;
  now?: Date;
  etaOptions?: EtaOptions;
  maxSolutions?: number;
}): MealSolverResult {
  const t0 = performance.now();
  const now = params.now ?? new Date();
  const maxSolutions = params.maxSolutions ?? 3;

  if (params.diners.length === 0) {
    return {
      feasible: false,
      solutions: [],
      blockingConstraint: "No diners specified.",
      solverLatencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const openRestaurants = params.restaurants.filter((r) =>
    isRestaurantOpen({ isOpen: r.isOpen, openHours: r.openHours }, now),
  );
  if (openRestaurants.length === 0) {
    return {
      feasible: false,
      solutions: [],
      blockingConstraint: "No restaurants in this city are open right now.",
      solverLatencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  let anyPassedEta = false;
  let anyAllDinersHaveSafeDish = false;
  let minPossibleTotal = Infinity;
  let failedCapDiner: string | null = null;
  let failedSafeDiner: string | null = null;

  const solutions: SolvedMealCart[] = [];

  for (const rest of openRestaurants) {
    const travelMinutes = calculateTravelMinutes(
      { lat: rest.lat, lng: rest.lng },
      params.userLocation,
      params.etaOptions,
    );
    const dishes = params.dishesByRestaurant.get(rest.id) ?? [];

    // Filter dishes per diner using ETA + authoritative checkDish()
    const optionsPerDiner: Array<SolverDishInput[]> = [];
    let restEtaOk = false;
    let missingSafeFor: string | null = null;

    for (const diner of params.diners) {
      const candidates = dishes
        .filter((d) => {
          const eta = d.prepMinutes + travelMinutes;
          if (params.maxEtaMinutes && eta > params.maxEtaMinutes) return false;
          restEtaOk = true;
          return checkDish(diner, d).allowed;
        })
        // Sort cheapest first (tie-break by highest rating) so first combo checks feasibility fast
        .sort((a, b) => a.pricePaise - b.pricePaise || b.rating - a.rating);

      if (candidates.length === 0) {
        missingSafeFor = `${diner.label} (${diner.diet}${diner.allergens.length ? `, no ${diner.allergens.join("/")}` : ""})`;
        failedSafeDiner ??= missingSafeFor;
        break;
      }
      // Keep top 4 diverse options (cheapest + highest rated) to stay fast & deterministic
      const picked: SolverDishInput[] = [];
      const seenNames = new Set<string>();
      for (const c of candidates) {
        const base = c.name.replace(/ \((Regular|Large|Combo|Special)\)$/, "");
        if (!seenNames.has(base) || candidates.length <= 4) {
          seenNames.add(base);
          picked.push(c);
        }
        if (picked.length >= 4) break;
      }
      optionsPerDiner.push(picked);
    }

    if (restEtaOk) anyPassedEta = true;
    if (missingSafeFor || optionsPerDiner.length !== params.diners.length) continue;
    anyAllDinersHaveSafeDish = true;

    // Strategy A: Cheapest safe cart (always guarantees finding a feasible cart under budget if one exists)
    const cheapestCombo = optionsPerDiner.map((opts) => opts[0]!);
    // Strategy B: Best-rated combo still within budget (if available)
    const ratedOptions = optionsPerDiner.map((opts) =>
      [...opts].sort((a, b) => b.rating - a.rating || a.pricePaise - b.pricePaise),
    );
    const bestRatedCombo = ratedOptions.map((opts) => opts[0]!);
    // Strategy C: Balanced mid-price combo
    const balancedCombo = optionsPerDiner.map((opts) => opts[Math.min(1, opts.length - 1)]!);

    const candidateCombos = [cheapestCombo, bestRatedCombo, balancedCombo];
    const seenSigs = new Set<string>();

    for (const combo of candidateCombos) {
      const sig = combo.map((d) => d.id).join("|");
      if (seenSigs.has(sig)) continue;
      seenSigs.add(sig);

      const maxPrep = Math.max(...combo.map((d) => d.prepMinutes));
      const etaMinutes = maxPrep + travelMinutes;
      if (params.maxEtaMinutes && etaMinutes > params.maxEtaMinutes) continue;

      const pricing = calculateOrderPricing(
        combo.map((d) => ({ unitPricePaise: d.pricePaise, quantity: 1 })),
      );
      minPossibleTotal = Math.min(minPossibleTotal, pricing.totalPaise);

      if (params.maxBudgetPaise && pricing.totalPaise > params.maxBudgetPaise) {
        continue;
      }

      const split = computeExactGroupSplit(
        params.diners.map((diner, idx) => ({
          participantId: diner.id,
          name: diner.label,
          subtotalPaise: combo[idx]!.pricePaise,
          spendingCapPaise: diner.spendingCapPaise ?? null,
        })),
      );

      const overCap = split.shares.find((s) => s.exceedsCap);
      if (overCap) {
        failedCapDiner ??= `${overCap.name} (cap ${formatPaise(overCap.spendingCapPaise!)}, share ${formatPaise(overCap.totalSharePaise)})`;
        continue;
      }

      solutions.push({
        restaurantId: rest.id,
        restaurantName: rest.name,
        cuisine: rest.cuisine,
        rating: rest.rating,
        etaMinutes,
        assignments: combo.map((dish, idx) => ({
          dinerId: params.diners[idx]!.id,
          dinerLabel: params.diners[idx]!.label,
          dishId: dish.id,
          dishName: dish.name,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          pricePaise: dish.pricePaise,
        })),
        pricing,
        perPersonSplits: split.shares,
        disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
      });
    }
  }

  // Prefer distinct restaurants across the top 3 carts, ranked by rating then total price
  solutions.sort(
    (a, b) =>
      b.rating - a.rating ||
      a.pricing.totalPaise - b.pricing.totalPaise ||
      a.etaMinutes - b.etaMinutes,
  );

  const distinct: SolvedMealCart[] = [];
  const usedRests = new Set<string>();
  for (const s of solutions) {
    if (!usedRests.has(s.restaurantId)) {
      usedRests.add(s.restaurantId);
      distinct.push(s);
    }
    if (distinct.length >= maxSolutions) break;
  }
  if (distinct.length < maxSolutions) {
    for (const s of solutions) {
      if (!distinct.includes(s)) distinct.push(s);
      if (distinct.length >= maxSolutions) break;
    }
  }

  const solverLatencyMs = Number((performance.now() - t0).toFixed(2));
  if (distinct.length > 0) {
    return {
      feasible: true,
      solutions: distinct,
      blockingConstraint: null,
      solverLatencyMs,
    };
  }

  let blockingConstraint = "No single open restaurant satisfies every constraint.";
  if (params.maxEtaMinutes && !anyPassedEta) {
    blockingConstraint = `No open restaurant can deliver within ${params.maxEtaMinutes} minutes.`;
  } else if (!anyAllDinersHaveSafeDish && failedSafeDiner) {
    blockingConstraint = `No single open restaurant has safe dishes for everyone — blocked for ${failedSafeDiner}.`;
  } else if (params.maxBudgetPaise && minPossibleTotal < Infinity) {
    blockingConstraint = `Lowest payable total across safe carts is ${formatPaise(minPossibleTotal)}, which exceeds your ${formatPaise(params.maxBudgetPaise)} budget (including delivery, packaging, and 5% GST).`;
  } else if (failedCapDiner) {
    blockingConstraint = `Individual spending cap exceeded for ${failedCapDiner}.`;
  }

  return {
    feasible: false,
    solutions: [],
    blockingConstraint,
    solverLatencyMs,
  };
}
