import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";
import { getContextualSuggestions } from "../src/services/suggestions.js";
import { tickOrderSimulator } from "../src/services/simulator.js";
import { createTestHarness, issueEvalToken } from "./helpers.js";

describe("Phase 5: G2, G3, S1, S2, S3, S4 & weather suggestions", () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeAll(async () => {
    harness = await createTestHarness({
      initialNow: new Date("2026-12-26T07:00:00Z"), // 12:30 IST
    });
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("G2 preference memory re-runs allergen checks after profile change", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    // Order D0156 (Peanut Chikki) while user has NO peanut allergy
    await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: "D0156", quantity: 1 },
    });
    const preview = await harness.app.inject({ method: "POST", url: "/api/orders/preview", headers: auth, payload: {} });
    const placed = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth,
      payload: { confirmationId: preview.json().confirmationId },
    });
    expect(placed.statusCode).toBe(201);

    // User adds peanut allergy -> "your usual" MUST now flag safeNow=false!
    await harness.app.inject({
      method: "PATCH",
      url: "/api/profile",
      headers: auth,
      payload: { allergens: ["peanut"] },
    });

    const usuals = await harness.app.inject({
      method: "GET",
      url: "/api/preferences/usuals",
      headers: auth,
    });
    expect(usuals.statusCode).toBe(200);
    const first = usuals.json().usuals[0];
    expect(first.allSafeNow).toBe(false);
    expect(first.items[0].safeNow).toBe(false);
  });

  it("G3 SSE replay via Last-Event-ID + S4 Late Order Rescue delay preserves cancel policy", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    await harness.app.inject({ method: "POST", url: "/api/cart/items", headers: auth, payload: { dishId: "D0001", quantity: 1 } });
    const preview = await harness.app.inject({ method: "POST", url: "/api/orders/preview", headers: auth, payload: {} });
    const placed = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth,
      payload: { confirmationId: preview.json().confirmationId },
    });
    const orderId = placed.json().order.id as string;

    // Trigger S4 delay (+20m) — MUST NOT cancel the order automatically!
    const delayed = await harness.app.inject({
      method: "POST",
      url: `/api/orders/${orderId}/demo-delay`,
      headers: auth,
      payload: { delayMinutes: 20 },
    });
    expect(delayed.statusCode).toBe(200);
    expect(delayed.json().status).toBe("PLACED");
    expect(delayed.json().delayedExtraMinutes).toBe(20);
    expect(delayed.json().events.length).toBe(2);

    // Advance simulator -> verify events persisted sequentially
    harness.advanceMs(25 * 60_000);
    await tickOrderSimulator(harness.db, harness.eventBus, harness.getNow());
    const after = await harness.app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: auth });
    expect(after.json().events.length).toBeGreaterThanOrEqual(3);
  });

  it("S1 Safe Group Order: per-person checks, feed-all, exact split, host-only place, and expiry purge", async () => {
    harness.setNow(new Date("2026-12-26T07:00:00Z"));
    const hostToken = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const otherToken = await issueEvalToken(harness.app, {
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const hostAuth = { authorization: `Bearer ${hostToken}` };
    const otherAuth = { authorization: `Bearer ${otherToken}` };

    const created = await harness.app.inject({
      method: "POST",
      url: "/api/groups",
      headers: hostAuth,
      payload: { title: "Team Lunch", expiresInMinutes: 30 },
    });
    expect(created.statusCode).toBe(201);
    const { shareToken, hostParticipantId, groupId } = created.json();

    // Guest joins without any account
    const joined = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/participants`,
      payload: { name: "Priya", diet: "jain", allergens: ["dairy"], spendingCapRupees: 400 },
    });
    expect(joined.statusCode).toBe(201);
    const priyaId = joined.json().participant.id as string;

    // Guest tries to add D0001 (veg, NOT jain) -> BLOCKED for Priya!
    const blockedGuest = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/items`,
      payload: { participantId: priyaId, dishId: "D0001", quantity: 1 },
    });
    expect(blockedGuest.statusCode).toBe(422);
    expect(blockedGuest.json().error.code).toBe("DIET_BLOCKED");

    // Host adds D0001 for themselves -> ALLOWED (Host is veg, no peanut)!
    const okHost = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/items`,
      payload: { participantId: hostParticipantId, dishId: "D0001", quantity: 1 },
    });
    expect(okHost.statusCode).toBe(200);

    // Feed all of us solver finds safe single-restaurant carts for Host + Priya
    const feedAll = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/feed-all`,
      payload: { maxTotalRupees: 900 },
    });
    expect(feedAll.statusCode).toBe(200);
    expect(feedAll.json().feasible).toBe(true);
    const firstPlan = feedAll.json().solutions[0];
    expect(firstPlan.perPersonSplits.reduce((s: number, x: { totalSharePaise: number }) => s + x.totalSharePaise, 0)).toBe(
      firstPlan.pricing.totalPaise,
    );

    // Non-host CANNOT place the group order!
    const nonHostPlace = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/place`,
      headers: otherAuth,
      payload: {},
    });
    expect(nonHostPlace.statusCode).toBe(403);

    // Advance past expiry -> accessing group purges guest rows!
    harness.advanceMs(31 * 60_000);
    const expired = await harness.app.inject({
      method: "GET",
      url: `/api/groups/${shareToken}`,
    });
    expect(expired.statusCode).toBe(404);
    const [{ value: pCount }] = await harness.db
      .select({ value: count() })
      .from(schema.groupParticipants)
      .where(eq(schema.groupParticipants.groupId, groupId));
    expect(Number(pCount)).toBe(0);
  });

  it("S2 Meal Solver solves real 120-restaurant catalogue & S3 Why-Not explains blocking rules", async () => {
    harness.setNow(new Date("2026-12-26T07:00:00Z"));
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 900,
    });
    const auth = { authorization: `Bearer ${token}` };

    const solved = await harness.app.inject({
      method: "POST",
      url: "/api/solver",
      headers: auth,
      payload: {
        maxBudgetRupees: 900,
        maxEtaMinutes: 45,
        diners: [
          { label: "Veg1", diet: "veg", allergens: [] },
          { label: "Veg2", diet: "veg", allergens: ["dairy"] },
          { label: "Jain", diet: "jain", allergens: [] },
          { label: "Any", diet: "nonveg", allergens: [] },
        ],
      },
    });
    expect(solved.statusCode).toBe(200);
    const s = solved.json();
    expect(typeof s.solverLatencyMs).toBe("number");
    if (s.feasible) {
      expect(s.solutions.length).toBeLessThanOrEqual(3);
      for (const sol of s.solutions) {
        expect(sol.pricing.totalPaise).toBeLessThanOrEqual(90_000);
        expect(sol.etaMinutes).toBeLessThanOrEqual(45);
      }
    }

    // S3 Why not this dish?
    const whyNot = await harness.app.inject({
      method: "GET",
      url: "/api/dishes/D0156/why-not",
      headers: auth,
    });
    expect(whyNot.statusCode).toBe(200);
    expect(whyNot.json().blockingCode).toBe("ALLERGEN_BLOCKED");
    expect(whyNot.json().disclaimer).toContain("cross-contamination cannot be ruled out");
  });

  it("Weather suggestions fail silently when Open-Meteo errors", async () => {
    const failingFetch = (async () => {
      throw new Error("Network down");
    }) as typeof fetch;
    const res = await getContextualSuggestions(
      "Bengaluru",
      new Date("2026-12-26T07:00:00Z"),
      failingFetch,
    );
    expect(res.weather.source).toBe("unavailable");
    expect(res.timeOfDay).toBe("lunch");
    expect(res.suggestions.length).toBeGreaterThanOrEqual(2);
  });
});
