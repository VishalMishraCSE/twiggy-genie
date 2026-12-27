import {
  ALLERGEN_SAFETY_DISCLAIMER,
  TwiggyDomainError,
  buildOrderSchedule,
  calculateEtaMinutes,
  checkDish,
  computeExactGroupSplit,
  createOutOfCityError,
  generateOpaqueToken,
  getNextTransitionAt,
  hashToken,
  isRestaurantOpen,
  isSameCity,
  normalizeUserAllergens,
  rupeesToPaise,
  solveGroupMeal,
  type City,
  type Diet,
} from "@twiggy/core";
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { EventEmitter } from "node:events";
import * as schema from "../db/schema.js";
import type { AnyPgDb, SafeUser } from "./auth.js";
import { getLocalOpenSuggestions } from "./commerce.js";
import type { OrderServiceDeps } from "./orders.js";

export const groupEventBus = new EventEmitter();
groupEventBus.setMaxListeners(500);

const DEFAULT_GROUP_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

/** Purges expired group orders + cascading guest diet/allergen records. */
export async function purgeExpiredGroupOrders(
  db: AnyPgDb,
  now: Date = new Date(),
): Promise<number> {
  const deleted = await db
    .delete(schema.groupOrders)
    .where(lte(schema.groupOrders.expiresAt, now))
    .returning({ id: schema.groupOrders.id });
  return deleted.length;
}

export async function createGroupOrder(
  db: AnyPgDb,
  host: SafeUser,
  input: { title?: string; expiresInMinutes?: number },
  now: Date = new Date(),
) {
  await purgeExpiredGroupOrders(db, now);
  const rawToken = generateOpaqueToken("grp");
  const ttlMs = Math.max(5, Math.min(240, input.expiresInMinutes ?? 120)) * 60_000 || DEFAULT_GROUP_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);

  const [group] = await db
    .insert(schema.groupOrders)
    .values({
      hostUserId: host.id,
      shareTokenHash: hashToken(rawToken),
      city: host.city,
      title: input.title?.trim() || `${host.name}'s Group Order`,
      status: "open",
      expiresAt,
      createdAt: now,
    })
    .returning();

  // Host automatically joins with their profile safety settings
  const [hostParticipant] = await db
    .insert(schema.groupParticipants)
    .values({
      groupId: group!.id,
      name: `${host.name} (Host)`,
      diet: host.diet,
      allergens: normalizeUserAllergens(host.allergens),
      spendingCapPaise: host.defaultBudgetPaise,
      isHost: true,
      createdAt: now,
    })
    .returning();

  return {
    shareToken: rawToken,
    groupId: group!.id,
    hostParticipantId: hostParticipant!.id,
    expiresAt: expiresAt.toISOString(),
  };
}

async function resolveActiveGroup(
  db: AnyPgDb,
  rawShareToken: string,
  now: Date,
) {
  await purgeExpiredGroupOrders(db, now);
  const [group] = await db
    .select()
    .from(schema.groupOrders)
    .where(eq(schema.groupOrders.shareTokenHash, hashToken(rawShareToken)))
    .limit(1);

  if (!group) {
    throw new TwiggyDomainError(
      "NOT_FOUND",
      "This group order link is invalid or has expired (guest data is deleted upon expiry).",
      "Ask the host to generate a fresh group link.",
      undefined,
      404,
    );
  }
  return group;
}

export async function getGroupOrderView(
  db: AnyPgDb,
  rawShareToken: string,
  now: Date = new Date(),
) {
  const group = await resolveActiveGroup(db, rawShareToken, now);
  const participants = await db
    .select()
    .from(schema.groupParticipants)
    .where(eq(schema.groupParticipants.groupId, group.id))
    .orderBy(asc(schema.groupParticipants.createdAt));

  const itemRows = await db
    .select({
      item: schema.groupItems,
      dish: schema.dishes,
    })
    .from(schema.groupItems)
    .innerJoin(schema.dishes, eq(schema.groupItems.dishId, schema.dishes.id))
    .where(eq(schema.groupItems.groupId, group.id))
    .orderBy(asc(schema.groupItems.createdAt));

  let restaurant: typeof schema.restaurants.$inferSelect | null = null;
  if (group.restaurantId) {
    const [r] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, group.restaurantId))
      .limit(1);
    restaurant = r ?? null;
  }

  const subtotals = participants.map((p) => {
    const mine = itemRows.filter((r) => r.item.participantId === p.id);
    const subtotalPaise = mine.reduce(
      (s, r) => s + r.dish.pricePaise * r.item.quantity,
      0,
    );
    return {
      participantId: p.id,
      name: p.name,
      subtotalPaise,
      spendingCapPaise: p.spendingCapPaise,
    };
  });

  const split = computeExactGroupSplit(subtotals);

  return {
    groupId: group.id,
    title: group.title,
    city: group.city as City,
    status: group.status,
    expiresAt: group.expiresAt.toISOString(),
    placedOrderId: group.placedOrderId,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          isOpenNow: isRestaurantOpen(
            { isOpen: restaurant.isOpen, openHours: restaurant.openHours },
            now,
          ),
        }
      : null,
    participants: participants.map((p) => ({
      id: p.id,
      name: p.name,
      diet: p.diet as Diet,
      allergens: p.allergens,
      spendingCapPaise: p.spendingCapPaise,
      isHost: p.isHost,
    })),
    items: itemRows.map(({ item, dish }) => ({
      id: item.id,
      participantId: item.participantId,
      dishId: dish.id,
      dishName: dish.name,
      quantity: item.quantity,
      unitPricePaise: dish.pricePaise,
      lineTotalPaise: dish.pricePaise * item.quantity,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    })),
    split,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}

export async function joinGroupOrder(
  db: AnyPgDb,
  rawShareToken: string,
  input: {
    name: string;
    diet: Diet;
    allergens: string[];
    spendingCapRupees?: number | null;
  },
  now: Date = new Date(),
) {
  const group = await resolveActiveGroup(db, rawShareToken, now);
  if (group.status !== "open") {
    throw new TwiggyDomainError(
      "CONFLICT",
      "This group order has already been placed.",
      "Start a new group order.",
    );
  }
  const [participant] = await db
    .insert(schema.groupParticipants)
    .values({
      groupId: group.id,
      name: input.name.trim(),
      diet: input.diet,
      allergens: normalizeUserAllergens(input.allergens),
      spendingCapPaise:
        input.spendingCapRupees !== undefined && input.spendingCapRupees !== null
          ? rupeesToPaise(input.spendingCapRupees)
          : null,
      isHost: false,
      createdAt: now,
    })
    .returning();

  groupEventBus.emit(`group:${group.id}`, { type: "updated" });
  return { participant };
}

export async function addGroupOrderItem(
  db: AnyPgDb,
  rawShareToken: string,
  input: { participantId: string; dishId: string; quantity: number },
  now: Date = new Date(),
) {
  const group = await resolveActiveGroup(db, rawShareToken, now);
  if (group.status !== "open") {
    throw new TwiggyDomainError(
      "CONFLICT",
      "This group order is closed.",
      "Start a new group order.",
    );
  }

  const [participant] = await db
    .select()
    .from(schema.groupParticipants)
    .where(
      and(
        eq(schema.groupParticipants.id, input.participantId),
        eq(schema.groupParticipants.groupId, group.id),
      ),
    )
    .limit(1);
  if (!participant) {
    throw new TwiggyDomainError("NOT_FOUND", "Participant not found in this group.", "Join the group first.");
  }

  const [dish] = await db
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.id, input.dishId))
    .limit(1);
  if (!dish) {
    throw new TwiggyDomainError("DISH_NOT_FOUND", `Dish ${input.dishId} not found.`, "Pick a valid dish.");
  }

  const [rest] = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, dish.restaurantId))
    .limit(1);
  if (!rest) {
    throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Restaurant not found.", "Choose an open local restaurant.");
  }
  if (!isSameCity(group.city, rest.city)) {
    const localSuggestions = await getLocalOpenSuggestions(db, group.city, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: group.city,
      localSuggestions,
    });
  }
  if (!isRestaurantOpen({ isOpen: rest.isOpen, openHours: rest.openHours }, now)) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", "Restaurant is currently closed.", "Choose an open restaurant.");
  }

  if (group.restaurantId && group.restaurantId !== rest.id) {
    throw new TwiggyDomainError(
      "CART_RESTAURANT_CONFLICT",
      `Group order is locked to restaurant ${group.restaurantId}.`,
      "Pick a dish from the group's chosen restaurant.",
    );
  }

  // CRITICAL S1 rule: check dish against THE PERSON IT IS FOR!
  const safety = checkDish(
    { diet: participant.diet, allergens: participant.allergens },
    dish,
  );
  if (!safety.allowed && safety.code) {
    throw new TwiggyDomainError(
      safety.code,
      `${dish.name} blocked for ${participant.name}: ${safety.blockingReasons.join(" ")}`,
      "Choose a dish matching that guest's diet and allergen rules.",
    );
  }

  await db.insert(schema.groupItems).values({
    groupId: group.id,
    participantId: participant.id,
    dishId: dish.id,
    quantity: input.quantity,
    createdAt: now,
  });

  if (!group.restaurantId) {
    await db
      .update(schema.groupOrders)
      .set({ restaurantId: rest.id })
      .where(eq(schema.groupOrders.id, group.id));
  }

  groupEventBus.emit(`group:${group.id}`, { type: "updated" });
  return getGroupOrderView(db, rawShareToken, now);
}

/** "Feed all of us" — finds one open restaurant satisfying EVERY participant's diet, allergens & cap. */
export async function feedAllGroup(
  db: AnyPgDb,
  rawShareToken: string,
  params: { maxTotalRupees?: number; maxEtaMinutes?: number },
  now: Date = new Date(),
  hostCoords?: { lat: number; lng: number },
) {
  const group = await resolveActiveGroup(db, rawShareToken, now);
  const participants = await db
    .select()
    .from(schema.groupParticipants)
    .where(eq(schema.groupParticipants.groupId, group.id))
    .orderBy(asc(schema.groupParticipants.createdAt));

  const restaurants = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.city, group.city));
  const restIds = restaurants.map((r) => r.id);
  const dishRows =
    restIds.length > 0
      ? await db.select().from(schema.dishes).where(inArray(schema.dishes.restaurantId, restIds))
      : [];

  const byRest = new Map<string, typeof dishRows>();
  for (const d of dishRows) {
    const arr = byRest.get(d.restaurantId) ?? [];
    arr.push(d);
    byRest.set(d.restaurantId, arr);
  }

  const userLocation =
    hostCoords ??
    (restaurants[0] ? { lat: restaurants[0].lat, lng: restaurants[0].lng } : { lat: 12.97, lng: 77.59 });

  return solveGroupMeal({
    diners: participants.map((p) => ({
      id: p.id,
      label: p.name,
      diet: p.diet as Diet,
      allergens: p.allergens,
      spendingCapPaise: p.spendingCapPaise,
    })),
    restaurants,
    dishesByRestaurant: byRest,
    userLocation,
    maxBudgetPaise: params.maxTotalRupees ? rupeesToPaise(params.maxTotalRupees) : null,
    maxEtaMinutes: params.maxEtaMinutes ?? null,
    now,
    maxSolutions: 3,
  });
}

/** Host-only placement of the group order (re-checks EVERY guest's item & open status!). */
export async function placeGroupOrderAsHost(
  deps: OrderServiceDeps,
  host: SafeUser,
  rawShareToken: string,
  acknowledgeHighValue = false,
) {
  const now = deps.getNow();
  const group = await resolveActiveGroup(deps.db, rawShareToken, now);
  if (group.hostUserId !== host.id) {
    throw new TwiggyDomainError(
      "FORBIDDEN",
      "Only the group host can preview or place the group order.",
      "Ask the host to confirm and place the order.",
      undefined,
      403,
    );
  }
  if (group.status !== "open" || !group.restaurantId) {
    throw new TwiggyDomainError(
      "CART_EMPTY",
      "Group order has no items or was already placed.",
      "Add items before placing.",
    );
  }

  const participants = await deps.db
    .select()
    .from(schema.groupParticipants)
    .where(eq(schema.groupParticipants.groupId, group.id));
  const pMap = new Map(participants.map((p) => [p.id, p]));

  const rows = await deps.db
    .select({ item: schema.groupItems, dish: schema.dishes })
    .from(schema.groupItems)
    .innerJoin(schema.dishes, eq(schema.groupItems.dishId, schema.dishes.id))
    .where(eq(schema.groupItems.groupId, group.id));

  if (rows.length === 0) {
    throw new TwiggyDomainError("CART_EMPTY", "Group order is empty.", "Add at least one item.");
  }

  const [rest] = await deps.db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, group.restaurantId))
    .limit(1);
  if (!rest) {
    throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Group restaurant not found.", "Choose another restaurant.");
  }
  if (!isSameCity(group.city, rest.city) || !isSameCity(host.city, rest.city)) {
    const targetCity = host.city;
    const localSuggestions = await getLocalOpenSuggestions(deps.db, targetCity, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: targetCity,
      localSuggestions,
    });
  }
  if (!isRestaurantOpen({ isOpen: rest.isOpen, openHours: rest.openHours }, now)) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", "Group restaurant is closed.", "Choose another restaurant.");
  }

  // Re-verify every guest's own item against that guest's diet & allergens
  for (const r of rows) {
    const owner = pMap.get(r.item.participantId);
    if (!owner) continue;
    const safety = checkDish({ diet: owner.diet, allergens: owner.allergens }, r.dish);
    if (!safety.allowed && safety.code) {
      throw new TwiggyDomainError(
        safety.code,
        `${r.dish.name} is unsafe for ${owner.name}: ${safety.blockingReasons.join(" ")}`,
        "Remove the blocked item before placing.",
      );
    }
  }

  const split = computeExactGroupSplit(
    participants.map((p) => ({
      participantId: p.id,
      name: p.name,
      subtotalPaise: rows
        .filter((r) => r.item.participantId === p.id)
        .reduce((s, r) => s + r.dish.pricePaise * r.item.quantity, 0),
      spendingCapPaise: p.spendingCapPaise,
    })),
  );

  if (split.pricing.needsHighValueConfirmation && !acknowledgeHighValue) {
    throw new TwiggyDomainError(
      "HIGH_VALUE_ACK_REQUIRED",
      `Group total is ₹${split.pricing.totalPaise / 100} (> ₹2,000). Explicit host high-value confirmation required.`,
      "Retry with acknowledgeHighValue: true after confirming.",
    );
  }

  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const etaMinutes = calculateEtaMinutes(
    maxPrep,
    { lat: rest.lat, lng: rest.lng },
    { lat: host.lat, lng: host.lng },
    deps.etaOptions,
  );
  const schedule = buildOrderSchedule(now, deps.simulatorSpeedMultiplier);

  const [created] = await deps.db.transaction(async (tx) => {
    const [order] = await tx
      .insert(schema.orders)
      .values({
        userId: host.id,
        restaurantId: rest.id,
        status: "PLACED",
        subtotalPaise: split.pricing.subtotalPaise,
        deliveryFeePaise: split.pricing.deliveryFeePaise,
        packagingFeePaise: split.pricing.packagingFeePaise,
        taxPaise: split.pricing.taxPaise,
        totalPaise: split.pricing.totalPaise,
        deliveryAddress: host.address,
        deliveryLat: host.lat,
        deliveryLng: host.lng,
        etaMinutes,
        delayedExtraMinutes: 0,
        scheduleJson: schedule as unknown as Record<string, string>,
        nextTransitionAt: getNextTransitionAt("PLACED", schedule),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(schema.orderItems).values(
      rows.map((r) => ({
        orderId: order!.id,
        dishId: r.dish.id,
        dishNameSnapshot: `${r.dish.name} (for ${pMap.get(r.item.participantId)?.name ?? "Guest"})`,
        unitPricePaise: r.dish.pricePaise,
        quantity: r.item.quantity,
        lineTotalPaise: r.dish.pricePaise * r.item.quantity,
        safetySnapshotJson: { participantId: r.item.participantId, disclaimer: ALLERGEN_SAFETY_DISCLAIMER },
      })),
    );

    await tx.insert(schema.orderEvents).values({
      seq: 1,
      orderId: order!.id,
      status: "PLACED",
      message: `Group order placed at ${rest.name} for ${participants.length} participant(s).`,
      createdAt: now,
    });

    await tx
      .update(schema.groupOrders)
      .set({ status: "placed", placedOrderId: order!.id })
      .where(eq(schema.groupOrders.id, group.id));

    return [order!];
  });

  groupEventBus.emit(`group:${group.id}`, { type: "placed", orderId: created.id });
  return { orderId: created.id, split };
}
