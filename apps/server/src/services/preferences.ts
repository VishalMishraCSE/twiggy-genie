import {
  ALLERGEN_SAFETY_DISCLAIMER,
  checkDish,
  isRestaurantOpen,
  type City,
  type Diet,
} from "@twiggy/core";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import * as schema from "../db/schema.js";
import type { AnyPgDb, SafeUser } from "./auth.js";

export interface UsualSuggestion {
  restaurantId: string;
  restaurantName: string;
  orderCount: number;
  lastOrderedAt: string;
  isOpenNow: boolean;
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    pricePaise: number;
    safeNow: boolean;
    blockingReason: string | null;
  }>;
  allSafeNow: boolean;
  disclaimer: string;
}

/**
 * G2: Preference memory ("your usual from X?").
 * Re-runs checkDish() and isRestaurantOpen() against the user's CURRENT profile & clock
 * so a newly added allergen or closed restaurant safely blocks reordering.
 * Never places an order automatically — always feeds cart + preview + confirmation.
 */
export async function getUsualOrdersForUser(
  db: AnyPgDb,
  user: SafeUser,
  now: Date = new Date(),
): Promise<UsualSuggestion[]> {
  const pastOrders = await db
    .select({
      order: schema.orders,
      restaurant: schema.restaurants,
    })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id))
    .where(and(eq(schema.orders.userId, user.id), ne(schema.orders.status, "CANCELLED")))
    .orderBy(desc(schema.orders.createdAt))
    .limit(20);

  if (pastOrders.length === 0) return [];

  const orderIds = pastOrders.map((p) => p.order.id);
  const allOrderItems = await db
    .select()
    .from(schema.orderItems)
    .where(inArray(schema.orderItems.orderId, orderIds));

  const dishIds = [...new Set(allOrderItems.map((i) => i.dishId))];
  const dishRows =
    dishIds.length > 0
      ? await db.select().from(schema.dishes).where(inArray(schema.dishes.id, dishIds))
      : [];
  const dishMap = new Map(dishRows.map((d) => [d.id, d]));

  const byRestaurant = new Map<
    string,
    {
      restaurant: typeof schema.restaurants.$inferSelect;
      count: number;
      latestOrderId: string;
      latestAt: Date;
    }
  >();

  for (const row of pastOrders) {
    const existing = byRestaurant.get(row.restaurant.id);
    if (!existing) {
      byRestaurant.set(row.restaurant.id, {
        restaurant: row.restaurant,
        count: 1,
        latestOrderId: row.order.id,
        latestAt: row.order.createdAt,
      });
    } else {
      existing.count += 1;
    }
  }

  const out: UsualSuggestion[] = [];
  for (const entry of byRestaurant.values()) {
    const openNow = isRestaurantOpen(
      { isOpen: entry.restaurant.isOpen, openHours: entry.restaurant.openHours },
      now,
    );
    const lines = allOrderItems.filter((i) => i.orderId === entry.latestOrderId);
    const evaluated = lines.map((line) => {
      const currentDish = dishMap.get(line.dishId);
      if (!currentDish) {
        return {
          dishId: line.dishId,
          name: line.dishNameSnapshot,
          quantity: line.quantity,
          pricePaise: line.unitPricePaise,
          safeNow: false,
          blockingReason: "Dish is no longer on the menu.",
        };
      }
      const check = checkDish(user, currentDish);
      return {
        dishId: currentDish.id,
        name: currentDish.name,
        quantity: line.quantity,
        pricePaise: currentDish.pricePaise,
        safeNow: check.allowed,
        blockingReason: check.allowed ? null : check.blockingReasons.join(" "),
      };
    });

    out.push({
      restaurantId: entry.restaurant.id,
      restaurantName: entry.restaurant.name,
      orderCount: entry.count,
      lastOrderedAt: entry.latestAt.toISOString(),
      isOpenNow: openNow,
      items: evaluated,
      allSafeNow: openNow && evaluated.every((i) => i.safeNow),
      disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
    });
  }

  return out
    .sort((a, b) => b.orderCount - a.orderCount || b.lastOrderedAt.localeCompare(a.lastOrderedAt))
    .slice(0, 3);
}

export function normalizeSuggestionCity(city: City | string, diet: Diet): string {
  return `${city}:${diet}`;
}
