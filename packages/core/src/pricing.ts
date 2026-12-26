import {
  FEE_CONFIG,
  HIGH_VALUE_THRESHOLD_PAISE,
} from "./constants.js";

export interface PricedLineInput {
  unitPricePaise: number;
  quantity: number;
}

export interface OrderPricingBreakdown {
  subtotalPaise: number;
  deliveryFeePaise: number;
  packagingFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  needsHighValueConfirmation: boolean;
}

/** Rounds basis-point percentage half-up to integer paise without floating point drift. */
export function applyBpsHalfUp(amountPaise: number, bps: number): number {
  const num = amountPaise * bps;
  return Math.floor((num + 5_000) / 10_000);
}

/** Converts dataset integer rupees to integer paise safely. */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new Error(`Invalid rupee amount: ${rupees}`);
  }
  return Math.round(rupees * 100);
}

/** Formats integer paise as Indian rupee display string, e.g. 34300 -> "₹343.00". */
export function formatPaise(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return rem === 0
    ? `${sign}₹${rupees.toLocaleString("en-IN")}`
    : `${sign}₹${rupees.toLocaleString("en-IN")}.${String(rem).padStart(2, "0")}`;
}

/**
 * Single authoritative order pricing formula (all integer paise):
 * - subtotal = sum(unitPricePaise * quantity)
 * - deliveryFee = 0 if empty or subtotal >= ₹500, else ₹30
 * - packagingFee = 0 if empty, else ₹10
 * - GST = 5% of (subtotal + packagingFee), rounded half-up
 * - total = subtotal + deliveryFee + packagingFee + GST
 * - needsHighValueConfirmation = total > ₹2,000.00 (strictly > 200000 paise)
 */
export function calculateOrderPricing(
  lines: ReadonlyArray<PricedLineInput>,
): OrderPricingBreakdown {
  let subtotalPaise = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.unitPricePaise) || line.unitPricePaise < 0) {
      throw new Error(`Invalid unitPricePaise: ${line.unitPricePaise}`);
    }
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error(`Invalid quantity: ${line.quantity}`);
    }
    subtotalPaise += line.unitPricePaise * line.quantity;
  }

  if (subtotalPaise === 0) {
    return {
      subtotalPaise: 0,
      deliveryFeePaise: 0,
      packagingFeePaise: 0,
      taxPaise: 0,
      totalPaise: 0,
      needsHighValueConfirmation: false,
    };
  }

  const deliveryFeePaise =
    subtotalPaise >= FEE_CONFIG.freeDeliverySubtotalPaise
      ? 0
      : FEE_CONFIG.deliveryFeePaise;
  const packagingFeePaise = FEE_CONFIG.packagingFeePaise;
  const taxPaise = applyBpsHalfUp(
    subtotalPaise + packagingFeePaise,
    FEE_CONFIG.gstRateBps,
  );
  const totalPaise = subtotalPaise + deliveryFeePaise + packagingFeePaise + taxPaise;

  return {
    subtotalPaise,
    deliveryFeePaise,
    packagingFeePaise,
    taxPaise,
    totalPaise,
    needsHighValueConfirmation: totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}
