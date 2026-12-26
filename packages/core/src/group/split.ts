import { calculateOrderPricing, type OrderPricingBreakdown } from "../pricing.js";

export interface GroupParticipantSubtotal {
  participantId: string;
  name: string;
  subtotalPaise: number;
  spendingCapPaise: number | null;
}

export interface GroupParticipantSplit extends GroupParticipantSubtotal {
  allocatedDeliveryPaise: number;
  allocatedPackagingPaise: number;
  allocatedTaxPaise: number;
  totalSharePaise: number;
  exceedsCap: boolean;
  exceededByPaise: number;
}

export interface GroupSplitResult {
  pricing: OrderPricingBreakdown;
  shares: GroupParticipantSplit[];
  exactSumCheckPaise: number;
}

/**
 * Largest-remainder proportional allocation of integer paise.
 * Guarantees sum(allocations) === poolPaise EXACTLY to the paisa.
 */
function allocateProportionalPaise(
  weights: ReadonlyArray<number>,
  poolPaise: number,
): number[] {
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  if (poolPaise === 0 || weights.length === 0 || totalWeight === 0) {
    return weights.map(() => 0);
  }

  const rawShares = weights.map((w) => (poolPaise * w) / totalWeight);
  const floors = rawShares.map((s) => Math.floor(s));
  let remainder = poolPaise - floors.reduce((s, f) => s + f, 0);

  const ranked = rawShares
    .map((s, idx) => ({ idx, frac: s - floors[idx]!, weight: weights[idx]! }))
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight || a.idx - b.idx);

  for (let i = 0; i < ranked.length && remainder > 0; i += 1) {
    floors[ranked[i]!.idx]! += 1;
    remainder -= 1;
  }
  return floors;
}

/**
 * S1: Exact per-person split including delivery fee, packaging fee, and GST.
 * Invariant: sum(shares[i].totalSharePaise) === pricing.totalPaise (exact to the paisa).
 */
export function computeExactGroupSplit(
  participants: ReadonlyArray<GroupParticipantSubtotal>,
): GroupSplitResult {
  const nonZero = participants.filter((p) => p.subtotalPaise > 0);
  const pricing = calculateOrderPricing(
    nonZero.map((p) => ({ unitPricePaise: p.subtotalPaise, quantity: 1 })),
  );

  const weights = participants.map((p) => p.subtotalPaise);
  const deliveryAlloc = allocateProportionalPaise(weights, pricing.deliveryFeePaise);
  const packagingAlloc = allocateProportionalPaise(weights, pricing.packagingFeePaise);
  const taxAlloc = allocateProportionalPaise(weights, pricing.taxPaise);

  const shares: GroupParticipantSplit[] = participants.map((p, idx) => {
    const d = deliveryAlloc[idx] ?? 0;
    const pkg = packagingAlloc[idx] ?? 0;
    const tax = taxAlloc[idx] ?? 0;
    const totalSharePaise = p.subtotalPaise + d + pkg + tax;
    const exceedsCap =
      p.spendingCapPaise !== null && totalSharePaise > p.spendingCapPaise;
    return {
      ...p,
      allocatedDeliveryPaise: d,
      allocatedPackagingPaise: pkg,
      allocatedTaxPaise: tax,
      totalSharePaise,
      exceedsCap,
      exceededByPaise: exceedsCap ? totalSharePaise - p.spendingCapPaise! : 0,
    };
  });

  const exactSumCheckPaise = shares.reduce((s, sh) => s + sh.totalSharePaise, 0);
  return { pricing, shares, exactSumCheckPaise };
}
