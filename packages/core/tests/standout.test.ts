import { describe, expect, it } from "vitest";
import {
  ALLERGEN_SAFETY_DISCLAIMER,
  buildSafetyReceiptLine,
  computeExactGroupSplit,
  solveGroupMeal,
} from "../src/index.js";

describe("S1 exact group paise split", () => {
  it("always sums allocated shares EXACTLY to the final payable total to the paisa", () => {
    const cases = [
      [
        { participantId: "p1", name: "A", subtotalPaise: 10_000, spendingCapPaise: 20_000 },
        { participantId: "p2", name: "B", subtotalPaise: 10_000, spendingCapPaise: 20_000 },
        { participantId: "p3", name: "C", subtotalPaise: 10_000, spendingCapPaise: 20_000 },
      ],
      [
        { participantId: "p1", name: "A", subtotalPaise: 14_300, spendingCapPaise: null },
        { participantId: "p2", name: "B", subtotalPaise: 28_600, spendingCapPaise: 30_000 },
        { participantId: "p3", name: "C", subtotalPaise: 19_900, spendingCapPaise: 22_000 },
      ],
    ];
    for (const c of cases) {
      const split = computeExactGroupSplit(c);
      expect(split.exactSumCheckPaise).toBe(split.pricing.totalPaise);
    }
  });
});

describe("S2 deterministic meal solver & S1 feed-all", () => {
  const now = new Date("2026-12-26T07:00:00Z"); // 12:30 IST
  const rests = [
    {
      id: "R1",
      name: "Safe Kitchen",
      city: "Bengaluru",
      cuisine: "South Indian",
      lat: 12.97,
      lng: 77.59,
      rating: 4.6,
      openHours: "10:00-23:00",
      isOpen: true,
    },
  ];
  const dishes = new Map([
    [
      "R1",
      [
        { id: "D1", restaurantId: "R1", name: "Idli Sambar", vegType: "veg" as const, jainFriendly: true, spiceLevel: 1, allergens: [], pricePaise: 12_000, prepMinutes: 10, rating: 4.5 },
        { id: "D2", restaurantId: "R1", name: "Paneer Dosa", vegType: "veg" as const, jainFriendly: false, spiceLevel: 2, allergens: ["dairy"], pricePaise: 20_000, prepMinutes: 12, rating: 4.7 },
        { id: "D3", restaurantId: "R1", name: "Chicken Fry", vegType: "nonveg" as const, jainFriendly: false, spiceLevel: 4, allergens: [], pricePaise: 22_000, prepMinutes: 15, rating: 4.8 },
      ],
    ],
  ]);

  it("finds safe single-restaurant cart respecting mixed diets, allergens, ETA, and payable budget", () => {
    const solved = solveGroupMeal({
      diners: [
        { id: "1", label: "Veg1", diet: "veg", allergens: ["dairy"] },
        { id: "2", label: "Veg2", diet: "veg", allergens: [] },
        { id: "3", label: "Jain", diet: "jain", allergens: [] },
        { id: "4", label: "NonVeg", diet: "nonveg", allergens: [] },
      ],
      restaurants: rests,
      dishesByRestaurant: dishes,
      userLocation: { lat: 12.97, lng: 77.59 },
      maxBudgetPaise: 90_000,
      maxEtaMinutes: 35,
      now,
    });
    expect(solved.feasible).toBe(true);
    expect(solved.solutions.length).toBeGreaterThanOrEqual(1);
    const first = solved.solutions[0]!;
    expect(first.pricing.totalPaise).toBeLessThanOrEqual(90_000);
    expect(first.etaMinutes).toBeLessThanOrEqual(35);
    // Dairy-free Veg1 must NOT get Paneer Dosa
    expect(first.assignments.find((a) => a.dinerId === "1")?.dishId).toBe("D1");
    expect(first.perPersonSplits.reduce((s, x) => s + x.totalSharePaise, 0)).toBe(
      first.pricing.totalPaise,
    );
    expect(solved.solverLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reports exact failing constraint when budget is impossible", () => {
    const failed = solveGroupMeal({
      diners: [{ id: "1", label: "Guest", diet: "veg", allergens: [] }],
      restaurants: rests,
      dishesByRestaurant: dishes,
      userLocation: { lat: 12.97, lng: 77.59 },
      maxBudgetPaise: 10_000,
      now,
    });
    expect(failed.feasible).toBe(false);
    expect(failed.blockingConstraint).toContain("exceeds your");
  });
});

describe("S3 Safety Receipt", () => {
  it("explains exact blocking rule and always attaches non-guarantee disclaimer", () => {
    const line = buildSafetyReceiptLine({
      user: { diet: "veg", allergens: ["peanut"], defaultBudgetPaise: 40_000 },
      dish: { id: "D0156", name: "Peanut Chikki", vegType: "veg", jainFriendly: true, allergens: ["peanut"], pricePaise: 15_000 },
      restaurant: { name: "Dosa Junction 7", isOpen: true, openHours: "10:00-23:00" },
      quantity: 1,
      etaMinutes: 20,
      orderTotalPaise: 19_950,
      now: new Date("2026-12-26T07:00:00Z"),
    });
    expect(line.allowed).toBe(false);
    expect(line.blockingCode).toBe("ALLERGEN_BLOCKED");
    expect(line.disclaimer).toBe(ALLERGEN_SAFETY_DISCLAIMER);
    expect(line.disclaimer.toLowerCase()).not.toContain("guaranteed safe");
  });
});
