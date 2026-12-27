import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";
import { tickOrderSimulator } from "../src/services/simulator.js";
import { createTestHarness, issueEvalToken } from "./helpers.js";

describe("commerce filters, menu cache, IST hours, cart switch & persisted simulator", () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeAll(async () => {
    harness = await createTestHarness({
      // 2026-12-26 12:30 IST (open for 10:00-23:00, closed for 18:00-02:00)
      initialNow: new Date("2026-12-26T07:00:00Z"),
    });
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("filters restaurants, caches menus, blocks cross-city ordering, and enforces single-restaurant consent", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Mumbai",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    const search = await harness.app.inject({
      method: "GET",
      url: "/api/restaurants?cuisine=South%20Indian&vegOnly=true&maxPriceRupees=350&minRating=3.5&page=1&pageSize=5",
      headers: auth,
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().city).toBe("Mumbai");
    expect(search.json().restaurants.length).toBeGreaterThan(0);

    // Cross-city get_menu("R001") remains readable for Mumbai user and computes real large ETA
    const m1 = await harness.app.inject({
      method: "GET",
      url: "/api/restaurants/R001/menu",
      headers: auth,
    });
    expect(m1.statusCode).toBe(200);
    const d0001 = m1.json().dishes.find((d: { id: string }) => d.id === "D0001");
    expect(d0001).toBeDefined();
    expect(d0001.etaMinutes).toBeGreaterThan(1000); // Mumbai -> Bengaluru distance

    // Second fetch hits menu cache
    const missesBefore = harness.menuCache.misses;
    const hitsBefore = harness.menuCache.hits;
    await harness.app.inject({ method: "GET", url: "/api/restaurants/R001/menu", headers: auth });
    expect(harness.menuCache.misses).toBe(missesBefore);
    expect(harness.menuCache.hits).toBe(hitsBefore + 1);

    // Cross-city ordering D0001 (Bengaluru) for Mumbai user -> OUT_OF_CITY with local suggestions!
    const crossAdd = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: "D0001", quantity: 1 },
    });
    expect(crossAdd.statusCode).toBe(422);
    expect(crossAdd.json().error.code).toBe("OUT_OF_CITY");
    expect(crossAdd.json().error.details.localSuggestions.length).toBeGreaterThan(0);
    expect(crossAdd.json().error.nextStep).toContain("Mumbai");

    // Pick two local open Mumbai restaurants for single-restaurant conflict test
    const mumbaiRests = (
      await harness.db
        .select()
        .from(schema.restaurants)
        .where(eq(schema.restaurants.city, "Mumbai"))
    ).filter((r) => r.isOpen && r.openHours === "10:00-23:00");
    expect(mumbaiRests.length).toBeGreaterThanOrEqual(2);
    const [mRest1, mRest2] = mumbaiRests;
    const safe1 = (
      await harness.db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.restaurantId, mRest1!.id))
    ).find((d) => d.vegType === "veg" && !d.allergens.includes("peanut"))!;
    const safe2 = (
      await harness.db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.restaurantId, mRest2!.id))
    ).find((d) => d.vegType === "veg" && !d.allergens.includes("peanut"))!;

    const add1 = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: safe1.id, quantity: 1 },
    });
    expect(add1.statusCode).toBe(200);

    // Adding from second Mumbai restaurant without replaceCart -> CART_RESTAURANT_CONFLICT
    const conflict = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: safe2.id, quantity: 1 },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("CART_RESTAURANT_CONFLICT");

    // With replaceCart: true -> succeeds
    const replaced = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: safe2.id, quantity: 1, replaceCart: true },
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json().restaurant.id).toBe(mRest2!.id);
  });

  it("blocks out-of-city orders at add, preview, place, AND group orders after city changes", async () => {
    harness.setNow(new Date("2026-12-26T07:00:00Z"));
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    // Add Bengaluru dish D0001 and get valid preview confirmation
    expect(
      (
        await harness.app.inject({
          method: "POST",
          url: "/api/cart/items",
          headers: auth,
          payload: { dishId: "D0001", quantity: 1 },
        })
      ).statusCode,
    ).toBe(200);
    const previewOk = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: auth,
      payload: {},
    });
    expect(previewOk.statusCode).toBe(200);
    const cfm = previewOk.json().confirmationId as string;

    // Create Bengaluru group order and add D0001
    const grp = await harness.app.inject({
      method: "POST",
      url: "/api/groups",
      headers: auth,
      payload: { title: "City Guard Group", expiresInMinutes: 30 },
    });
    const { shareToken, hostParticipantId } = grp.json();
    // Guest tries to add a Mumbai dish into Bengaluru group -> OUT_OF_CITY!
    const mumbaiRest = (
      await harness.db
        .select()
        .from(schema.restaurants)
        .where(eq(schema.restaurants.city, "Mumbai"))
    ).find((r) => r.isOpen && r.openHours === "10:00-23:00")!;
    const [mumbaiDish] = await harness.db
      .select()
      .from(schema.dishes)
      .where(eq(schema.dishes.restaurantId, mumbaiRest.id))
      .limit(1);
    const grpCrossAdd = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/items`,
      payload: { participantId: hostParticipantId, dishId: mumbaiDish!.id, quantity: 1 },
    });
    expect(grpCrossAdd.statusCode).toBe(422);
    expect(grpCrossAdd.json().error.code).toBe("OUT_OF_CITY");
    expect(grpCrossAdd.json().error.details.localSuggestions.length).toBeGreaterThan(0);

    // Add valid Bengaluru dish D0001 to group
    expect(
      (
        await harness.app.inject({
          method: "POST",
          url: `/api/groups/${shareToken}/items`,
          payload: { participantId: hostParticipantId, dishId: "D0001", quantity: 1 },
        })
      ).statusCode,
    ).toBe(200);

    // Now user moves profile city from Bengaluru -> Delhi
    expect(
      (
        await harness.app.inject({
          method: "PATCH",
          url: "/api/profile",
          headers: auth,
          payload: { city: "Delhi" },
        })
      ).statusCode,
    ).toBe(200);

    // Preview, Place, AND Group Place MUST all fail with OUT_OF_CITY!
    const previewOut = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: auth,
      payload: {},
    });
    expect(previewOut.statusCode).toBe(422);
    expect(previewOut.json().error.code).toBe("OUT_OF_CITY");

    const placeOut = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth,
      payload: { confirmationId: cfm },
    });
    expect(placeOut.statusCode).toBe(422);
    expect(placeOut.json().error.code).toBe("OUT_OF_CITY");

    const grpPlaceOut = await harness.app.inject({
      method: "POST",
      url: `/api/groups/${shareToken}/place`,
      headers: auth,
      payload: {},
    });
    expect(grpPlaceOut.statusCode).toBe(422);
    expect(grpPlaceOut.json().error.code).toBe("OUT_OF_CITY");
  });

  it("blocks closed restaurants at add, preview, AND place (including midnight-wrap hours)", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    // R013 has is_open: false
    const [closedDish] = await harness.db
      .select()
      .from(schema.dishes)
      .where(eq(schema.dishes.restaurantId, "R013"))
      .limit(1);
    const addClosed = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: closedDish!.id, quantity: 1 },
    });
    expect(addClosed.statusCode).toBe(409);
    expect(addClosed.json().error.code).toBe("RESTAURANT_CLOSED");

    // R010 is in Hyderabad and has 18:00-02:00 IST -> closed at 12:30 IST
    const hydToken = await issueEvalToken(harness.app, {
      diet: "nonveg",
      allergens: [],
      city: "Hyderabad",
      budget: 1000,
    });
    const hydAuth = { authorization: `Bearer ${hydToken}` };
    const [nightDish] = await harness.db
      .select()
      .from(schema.dishes)
      .where(eq(schema.dishes.restaurantId, "R010"))
      .limit(1);
    const addNightClosed = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: hydAuth,
      payload: { dishId: nightDish!.id, quantity: 1 },
    });
    expect(addNightClosed.statusCode).toBe(409);
    expect(addNightClosed.json().error.code).toBe("RESTAURANT_CLOSED");

    // Set clock to 01:00 IST (19:30 UTC previous day) -> R010 is OPEN!
    harness.setNow(new Date("2026-12-25T19:30:00Z"));
    const addNightOpen = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: hydAuth,
      payload: { dishId: nightDish!.id, quantity: 1 },
    });
    expect(addNightOpen.statusCode).toBe(200);

    const previewOpen = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: hydAuth,
      payload: {},
    });
    expect(previewOpen.statusCode).toBe(200);
    const cfm = previewOpen.json().confirmationId as string;
    expect(cfm).toBeTruthy();

    // Advance clock to 02:05 IST -> R010 JUST CLOSED before place_order!
    harness.setNow(new Date("2026-12-25T20:35:00Z"));
    const previewClosed = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: hydAuth,
      payload: {},
    });
    expect(previewClosed.statusCode).toBe(409);
    expect(previewClosed.json().error.code).toBe("RESTAURANT_CLOSED");

    const placeClosed = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: hydAuth,
      payload: { confirmationId: cfm },
    });
    expect(placeClosed.statusCode).toBe(409);
    expect(placeClosed.json().error.code).toBe("RESTAURANT_CLOSED");
  });

  it("advances order lifecycle from persisted timestamps and blocks cancel after ACCEPTED", async () => {
    harness.setNow(new Date("2026-12-26T07:00:00Z")); // 12:30 IST
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const auth = { authorization: `Bearer ${token}` };

    await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: auth,
      payload: { dishId: "D0001", quantity: 1 },
    });
    const preview = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: auth,
      payload: {},
    });
    const placed = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth,
      payload: { confirmationId: preview.json().confirmationId },
    });
    expect(placed.statusCode).toBe(201);
    const orderId = placed.json().order.id as string;
    expect(placed.json().order.status).toBe("PLACED");

    // Advance 20s -> ACCEPTED (cancel still allowed, but let's advance to PREPARING)
    harness.advanceMs(20_000);
    await tickOrderSimulator(harness.db, harness.eventBus, harness.getNow());
    let track = await harness.app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: auth });
    expect(track.json().status).toBe("ACCEPTED");
    expect(track.json().canCancel).toBe(true);

    // Advance 40s -> PREPARING (cancel blocked!)
    harness.advanceMs(40_000);
    await tickOrderSimulator(harness.db, harness.eventBus, harness.getNow());
    track = await harness.app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: auth });
    expect(track.json().status).toBe("PREPARING");
    expect(track.json().canCancel).toBe(false);

    const cancelLate = await harness.app.inject({
      method: "POST",
      url: `/api/orders/${orderId}/cancel`,
      headers: auth,
      payload: { reason: "Too late" },
    });
    expect(cancelLate.statusCode).toBe(409);
    expect(cancelLate.json().error.code).toBe("CANCEL_NOT_ALLOWED");

    // Advance past total duration -> jumps forward cleanly to DELIVERED
    harness.advanceMs(300_000);
    await tickOrderSimulator(harness.db, harness.eventBus, harness.getNow());
    track = await harness.app.inject({ method: "GET", url: `/api/orders/${orderId}`, headers: auth });
    expect(track.json().status).toBe("DELIVERED");
    expect(track.json().events.map((e: { status: string }) => e.status)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
  });
});
