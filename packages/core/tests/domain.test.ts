import { describe, expect, it } from "vitest";
import {
  accelerateOrderSchedule,
  buildOrderSchedule,
  calculateEtaMinutes,
  calculateOrderPricing,
  calculateTravelMinutes,
  canCancelOrder,
  canTransitionOrder,
  computeDueTransitions,
  delayOrderSchedule,
  evaluateConfirmation,
  generateOpaqueToken,
  hashToken,
  haversineKm,
  isRestaurantOpen,
  isWithinOpenHours,
  rupeesToPaise,
  verifyTokenHash,
} from "../src/index.js";

describe("pricing (integer paise)", () => {
  it("returns zeros for empty cart", () => {
    expect(calculateOrderPricing([])).toEqual({
      subtotalPaise: 0,
      deliveryFeePaise: 0,
      packagingFeePaise: 0,
      taxPaise: 0,
      totalPaise: 0,
      needsHighValueConfirmation: false,
    });
  });

  it("charges delivery fee below ₹500 and waives it at ₹500+", () => {
    const below = calculateOrderPricing([{ unitPricePaise: 30_000, quantity: 1 }]);
    expect(below.deliveryFeePaise).toBe(3_000);
    expect(below.packagingFeePaise).toBe(1_000);
    // 5% of (30000 + 1000) = 1550
    expect(below.taxPaise).toBe(1_550);
    expect(below.totalPaise).toBe(35_550);

    const free = calculateOrderPricing([{ unitPricePaise: 50_000, quantity: 1 }]);
    expect(free.deliveryFeePaise).toBe(0);
    expect(free.packagingFeePaise).toBe(1_000);
    // 5% of 51000 = 2550
    expect(free.taxPaise).toBe(2_550);
    expect(free.totalPaise).toBe(53_550);
  });

  it("applies high-value boundary strictly above ₹2,000.00 (200000 paise)", () => {
    // Find exact 200000 check: subtotal 189500 -> pkg 1000 -> 5% of 190500 = 9525 -> total 200025 (> 200000)
    const justAbove = calculateOrderPricing([{ unitPricePaise: 189_500, quantity: 1 }]);
    expect(justAbove.totalPaise).toBe(200_025);
    expect(justAbove.needsHighValueConfirmation).toBe(true);

    // Subtotal 189400 -> pkg 1000 -> 5% of 190400 = 9520 -> total 199920 (<= 200000)
    const below = calculateOrderPricing([{ unitPricePaise: 189_400, quantity: 1 }]);
    expect(below.totalPaise).toBe(199_920);
    expect(below.needsHighValueConfirmation).toBe(false);

    // Subtotal 189476 -> pkg 1000 -> 5% half-up of 190476 = 9524 -> EXACTLY 200000 (₹2,000.00, NOT high-value)
    const exact2000 = calculateOrderPricing([{ unitPricePaise: 189_476, quantity: 1 }]);
    expect(exact2000.totalPaise).toBe(200_000);
    expect(exact2000.needsHighValueConfirmation).toBe(false);

    // Subtotal 189477 -> pkg 1000 -> 5% half-up of 190477 = 9524 -> 200001 (₹2,000.01, IS high-value)
    const onePaisaOver = calculateOrderPricing([{ unitPricePaise: 189_477, quantity: 1 }]);
    expect(onePaisaOver.totalPaise).toBe(200_001);
    expect(onePaisaOver.needsHighValueConfirmation).toBe(true);

    // Exact rounding half-up: 5% of (10000 + 1000 + 10) = 550.5 -> 551
    const halfUp = calculateOrderPricing([{ unitPricePaise: 10_010, quantity: 1 }]);
    expect(halfUp.taxPaise).toBe(551);
  });

  it("converts dataset rupees to integer paise", () => {
    expect(rupeesToPaise(343)).toBe(34_300);
  });
});

describe("ETA & Haversine", () => {
  it("computes minimum 5 minutes travel for same coordinate", () => {
    const p = { lat: 12.96801, lng: 77.5871 };
    expect(haversineKm(p, p)).toBeCloseTo(0, 6);
    expect(calculateTravelMinutes(p, p)).toBe(5);
    expect(calculateEtaMinutes(10, p, p)).toBe(15);
  });

  it("computes realistic city travel time with road factor", () => {
    const user = { lat: 12.96801, lng: 77.5871 };
    const r001 = { lat: 13.04221, lng: 77.61355 };
    const km = haversineKm(user, r001);
    expect(km).toBeGreaterThan(8);
    expect(km).toBeLessThan(10);
    const eta = calculateEtaMinutes(10, r001, user);
    // ~8.74 * 1.3 / 25 * 60 = ~27.3 -> ceil 28 + 10 = 38
    expect(eta).toBeGreaterThanOrEqual(36);
    expect(eta).toBeLessThanOrEqual(41);
  });
});

describe("IST opening hours (injectable clock + midnight wrap)", () => {
  it("evaluates standard 10:00-23:00 window in Asia/Kolkata", () => {
    // 10:00 IST = 04:30 UTC
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-26T04:30:00Z"))).toBe(true);
    // 09:59 IST = 04:29 UTC
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-26T04:29:00Z"))).toBe(false);
    // 22:59 IST = 17:29 UTC
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-26T17:29:00Z"))).toBe(true);
    // 23:00 IST = 17:30 UTC
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-26T17:30:00Z"))).toBe(false);
  });

  it("evaluates past-midnight 18:00-02:00 window in Asia/Kolkata", () => {
    // 18:00 IST = 12:30 UTC
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-26T12:30:00Z"))).toBe(true);
    // 01:30 IST = 20:00 UTC previous day
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T20:00:00Z"))).toBe(true);
    // 02:00 IST = 20:30 UTC previous day
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T20:30:00Z"))).toBe(false);
    // 14:00 IST = 08:30 UTC
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-26T08:30:00Z"))).toBe(false);
  });

  it("respects isOpen flag and fails closed on invalid hours", () => {
    const noonIst = new Date("2026-12-26T06:30:00Z");
    expect(isRestaurantOpen({ isOpen: false, openHours: "10:00-23:00" }, noonIst)).toBe(false);
    expect(isRestaurantOpen({ isOpen: true, openHours: "bad-hours" }, noonIst)).toBe(false);
    expect(isRestaurantOpen({ isOpen: true, openHours: "10:00-23:00" }, noonIst)).toBe(true);
  });
});

describe("order lifecycle FSM & simulator schedule", () => {
  it("allows only forward transitions and restricts cancel to PLACED/ACCEPTED", () => {
    expect(canTransitionOrder("PLACED", "ACCEPTED")).toBe(true);
    expect(canTransitionOrder("ACCEPTED", "PREPARING")).toBe(true);
    expect(canTransitionOrder("PREPARING", "OUT_FOR_DELIVERY")).toBe(true);
    expect(canTransitionOrder("OUT_FOR_DELIVERY", "DELIVERED")).toBe(true);
    expect(canTransitionOrder("PREPARING", "PLACED")).toBe(false);
    expect(canTransitionOrder("DELIVERED", "CANCELLED")).toBe(false);

    expect(canCancelOrder("PLACED")).toBe(true);
    expect(canCancelOrder("ACCEPTED")).toBe(true);
    expect(canCancelOrder("PREPARING")).toBe(false);
    expect(canCancelOrder("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancelOrder("DELIVERED")).toBe(false);
    expect(canCancelOrder("CANCELLED")).toBe(false);
  });

  it("advances based on persisted timestamps and supports delay shifts", () => {
    const start = new Date("2026-12-26T06:00:00Z");
    const schedule = buildOrderSchedule(start, 1);
    expect(computeDueTransitions("PLACED", schedule, new Date(start.getTime() + 10_000))).toEqual([]);
    expect(computeDueTransitions("PLACED", schedule, new Date(start.getTime() + 50_000))).toEqual([
      "ACCEPTED",
      "PREPARING",
    ]);

    const delayed = delayOrderSchedule("PREPARING", schedule, 15);
    expect(new Date(delayed.PREPARING).getTime()).toBe(new Date(schedule.PREPARING).getTime());
    expect(new Date(delayed.OUT_FOR_DELIVERY).getTime()).toBe(
      new Date(schedule.OUT_FOR_DELIVERY).getTime() + 15 * 60_000,
    );
  });

  it("accelerates only remaining future transitions without skipping or reversing states", () => {
    const start = new Date("2026-12-26T06:00:00Z");
    const schedule = buildOrderSchedule(start, 1);
    const now = new Date(start.getTime() + 19_000); // 4s into ACCEPTED (11s remaining until PREPARING? wait: 15s + 30s = 45s -> 26s left)
    const fast = accelerateOrderSchedule("ACCEPTED", schedule, now, 4);
    // Past/reached stages stay strictly untouched
    expect(fast.PLACED).toBe(schedule.PLACED);
    expect(fast.ACCEPTED).toBe(schedule.ACCEPTED);
    // Future stages stay strictly monotonic and after `now`
    const tPrep = new Date(fast.PREPARING).getTime();
    const tOut = new Date(fast.OUT_FOR_DELIVERY).getTime();
    const tDel = new Date(fast.DELIVERED).getTime();
    expect(tPrep).toBeGreaterThan(now.getTime());
    expect(tPrep - now.getTime()).toBeCloseTo(6_500, -2); // 26_000 / 4 = 6_500ms
    expect(tOut - tPrep).toBe(15_000); // 60_000 / 4
    expect(tDel - tOut).toBe(15_000); // 60_000 / 4
    // Terminal orders stay untouched
    expect(accelerateOrderSchedule("DELIVERED", schedule, now, 4)).toEqual(schedule);
    expect(accelerateOrderSchedule("CANCELLED", schedule, now, 4)).toEqual(schedule);
  });
});

describe("confirmation tokens", () => {
  it("generates opaque tokens, hashes deterministically, verifies constant-time", () => {
    const raw = generateOpaqueToken("cfm");
    const digest = hashToken(raw);
    expect(digest).toHaveLength(64);
    expect(verifyTokenHash(raw, digest)).toBe(true);
    expect(verifyTokenHash(`${raw}x`, digest)).toBe(false);
    expect(verifyTokenHash(raw, "not-a-hash")).toBe(false);
  });

  it("evaluates valid, expired, cart changed, foreign user, and idempotent replay", () => {
    const now = new Date("2026-12-26T06:00:00Z");
    const validRec = {
      userId: "u1",
      cartVersion: 2,
      totalPaise: 35_000,
      expiresAt: new Date(now.getTime() + 60_000),
      consumedAt: null,
      orderId: null,
    };

    expect(
      evaluateConfirmation(validRec, { userId: "u1", cartVersion: 2, totalPaise: 35_000, now }),
    ).toEqual({ status: "valid" });

    expect(
      evaluateConfirmation(validRec, { userId: "u2", cartVersion: 2, totalPaise: 35_000, now }),
    ).toMatchObject({ status: "invalid", code: "CONFIRMATION_INVALID" });

    expect(
      evaluateConfirmation(validRec, { userId: "u1", cartVersion: 3, totalPaise: 35_000, now }),
    ).toMatchObject({ status: "invalid", code: "CART_CHANGED" });

    expect(
      evaluateConfirmation(validRec, { userId: "u1", cartVersion: 2, totalPaise: 40_000, now }),
    ).toMatchObject({ status: "invalid", code: "CART_CHANGED" });

    expect(
      evaluateConfirmation(
        { ...validRec, expiresAt: new Date(now.getTime() - 1) },
        { userId: "u1", cartVersion: 2, totalPaise: 35_000, now },
      ),
    ).toMatchObject({ status: "invalid", code: "CONFIRMATION_EXPIRED" });

    expect(
      evaluateConfirmation(
        { ...validRec, consumedAt: now, orderId: "ord-123" },
        { userId: "u1", cartVersion: 3, totalPaise: 99_999, now },
      ),
    ).toEqual({ status: "idempotent_replay", orderId: "ord-123" });
  });
});
