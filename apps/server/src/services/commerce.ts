import {
  TwiggyDomainError,
  calculateEtaMinutes,
  calculateOrderPricing,
  calculateTravelMinutes,
  checkDish,
  createOutOfCityError,
  formatUntrustedDescription,
  haversineKm,
  isRestaurantOpen,
  isSameCity,
  rupeesToPaise,
  type City,
  type Cuisine,
  type EtaOptions,
  type LocalRestaurantSuggestion,
  type OrderPricingBreakdown,
} from "@twiggy/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { TtlCache } from "../lib/cache.js";
import type { AnyPgDb, SafeUser } from "./auth.js";

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRow {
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

interface CachedMenuPayload {
  restaurant: RestaurantRow;
  dishes: DishRow[];
}

export interface CommerceServiceDeps {
  db: AnyPgDb;
  getNow: () => Date;
  etaOptions: EtaOptions;
  menuCache: TtlCache<CachedMenuPayload>;
}

export interface SearchRestaurantsParams {
  city?: City;
  query?: string;
  cuisine?: Cuisine;
  vegOnly?: boolean;
  maxPriceRupees?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  openOnly?: boolean;
  includeSafeDishesOnly?: boolean;
  includeDescription?: boolean;
  page?: number;
  pageSize?: number;
}

export async function searchRestaurantsForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
  params: SearchRestaurantsParams,
) {
  const now = deps.getNow();
  const effectiveCity = params.city ?? user.city;
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 15;
  const openOnly = params.openOnly ?? true;
  const includeSafeOnly = params.includeSafeDishesOnly ?? true;
  const maxPricePaise =
    params.maxPriceRupees !== undefined ? rupeesToPaise(params.maxPriceRupees) : null;

  const conditions = [eq(schema.restaurants.city, effectiveCity)];
  if (params.cuisine) {
    conditions.push(eq(schema.restaurants.cuisine, params.cuisine));
  }
  if (params.minRating !== undefined) {
    conditions.push(sql`${schema.restaurants.rating} >= ${params.minRating}`);
  }

  const restaurantRows = await deps.db
    .select()
    .from(schema.restaurants)
    .where(and(...conditions))
    .orderBy(sql`${schema.restaurants.rating} DESC`, asc(schema.restaurants.id));

  if (restaurantRows.length === 0) {
    return {
      city: effectiveCity,
      page,
      pageSize,
      total: 0,
      hasMore: false,
      restaurants: [],
    };
  }

  const restIds = restaurantRows.map((r) => r.id);
  const dishRows = await deps.db
    .select()
    .from(schema.dishes)
    .where(inArray(schema.dishes.restaurantId, restIds));

  const dishesByRest = new Map<string, DishRow[]>();
  for (const d of dishRows) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  const queryLower = params.query?.trim().toLowerCase() ?? "";
  const userPoint = { lat: user.lat, lng: user.lng };

  const matched = [];
  for (const r of restaurantRows) {
    const openNow = isRestaurantOpen({ isOpen: r.isOpen, openHours: r.openHours }, now);
    if (openOnly && !openNow) continue;

    const restPoint = { lat: r.lat, lng: r.lng };
    const distanceKm = Number(haversineKm(userPoint, restPoint).toFixed(2));
    const travelMinutes = calculateTravelMinutes(restPoint, userPoint, deps.etaOptions);
    const dishes = dishesByRest.get(r.id) ?? [];

    const nameMatchesQuery =
      !queryLower ||
      r.name.toLowerCase().includes(queryLower) ||
      r.cuisine.toLowerCase().includes(queryLower);

    const matchingDishes = dishes.filter((d) => {
      if (params.vegOnly && d.vegType !== "veg") return false;
      if (maxPricePaise !== null && d.pricePaise > maxPricePaise) return false;
      if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) {
        return false;
      }
      if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) {
        return false;
      }
      const eta = d.prepMinutes + travelMinutes;
      if (params.maxEtaMinutes !== undefined && eta > params.maxEtaMinutes) {
        return false;
      }
      if (queryLower && !nameMatchesQuery && !d.name.toLowerCase().includes(queryLower)) {
        return false;
      }
      if (includeSafeOnly) {
        return checkDish(user, d).allowed;
      }
      return true;
    });

    if (matchingDishes.length === 0) continue;

    const minSafePricePaise = Math.min(...matchingDishes.map((d) => d.pricePaise));
    const minEtaMinutes = Math.min(
      ...matchingDishes.map((d) => d.prepMinutes + travelMinutes),
    );

    matched.push({
      id: r.id,
      name: r.name,
      city: r.city as City,
      cuisine: r.cuisine as Cuisine,
      rating: r.rating,
      openHours: r.openHours,
      isOpenNow: openNow,
      priceBand: r.priceBand,
      lat: r.lat,
      lng: r.lng,
      distanceKm,
      estimatedEtaMinutes: minEtaMinutes,
      safeDishCount: matchingDishes.length,
      minSafePricePaise,
      minSafePriceRupees: minSafePricePaise / 100,
      ...(params.includeDescription
        ? { descriptionData: formatUntrustedDescription(r.description) }
        : {}),
    });
  }

  matched.sort(
    (a, b) =>
      b.rating - a.rating ||
      a.estimatedEtaMinutes - b.estimatedEtaMinutes ||
      a.id.localeCompare(b.id),
  );

  const total = matched.length;
  const start = (page - 1) * pageSize;
  const pageItems = matched.slice(start, start + pageSize);

  return {
    city: effectiveCity,
    page,
    pageSize,
    total,
    hasMore: start + pageSize < total,
    restaurants: pageItems,
  };
}

export async function getMenuForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
  params: {
    restaurantId: string;
    query?: string;
    vegOnly?: boolean;
    maxPriceRupees?: number;
    minSpiceLevel?: number;
    maxSpiceLevel?: number;
    includeBlocked?: boolean;
    includeDescription?: boolean;
  },
) {
  const now = deps.getNow();
  const cacheKey = `menu:${params.restaurantId}`;
  let cached = deps.menuCache.get(cacheKey, now.getTime());

  if (!cached) {
    const [restRow] = await deps.db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, params.restaurantId))
      .limit(1);

    if (!restRow) {
      throw new TwiggyDomainError(
        "RESTAURANT_NOT_FOUND",
        `Restaurant "${params.restaurantId}" was not found.`,
        "Call search_restaurants to discover valid restaurant IDs.",
      );
    }

    const dishRows = await deps.db
      .select()
      .from(schema.dishes)
      .where(eq(schema.dishes.restaurantId, restRow.id))
      .orderBy(asc(schema.dishes.id));

    cached = { restaurant: restRow, dishes: dishRows };
    deps.menuCache.set(cacheKey, cached, now.getTime());
  }

  const r = cached.restaurant;
  const openNow = isRestaurantOpen({ isOpen: r.isOpen, openHours: r.openHours }, now);
  const restPoint = { lat: r.lat, lng: r.lng };
  const userPoint = { lat: user.lat, lng: user.lng };
  const distanceKm = Number(haversineKm(userPoint, restPoint).toFixed(2));
  const queryLower = params.query?.trim().toLowerCase() ?? "";
  const maxPricePaise =
    params.maxPriceRupees !== undefined ? rupeesToPaise(params.maxPriceRupees) : null;
  const includeBlocked = params.includeBlocked ?? true;

  const dishes = cached.dishes
    .filter((d) => {
      if (params.vegOnly && d.vegType !== "veg") return false;
      if (maxPricePaise !== null && d.pricePaise > maxPricePaise) return false;
      if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) {
        return false;
      }
      if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) {
        return false;
      }
      if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      return true;
    })
    .map((d) => {
      const safety = checkDish(user, d);
      const etaMinutes = calculateEtaMinutes(
        d.prepMinutes,
        restPoint,
        userPoint,
        deps.etaOptions,
      );
      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: safety.normalizedDishAllergens,
        pricePaise: d.pricePaise,
        priceRupees: d.pricePaise / 100,
        prepMinutes: d.prepMinutes,
        etaMinutes,
        rating: d.rating,
        safety: {
          allowed: safety.allowed,
          code: safety.code,
          blockingReasons: safety.blockingReasons,
          checks: safety.checks,
          disclaimer: safety.disclaimer,
        },
      };
    })
    .filter((d) => includeBlocked || d.safety.allowed);

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city as City,
      cuisine: r.cuisine as Cuisine,
      rating: r.rating,
      openHours: r.openHours,
      isOpenNow: openNow,
      priceBand: r.priceBand,
      distanceKm,
      ...(params.includeDescription
        ? { descriptionData: formatUntrustedDescription(r.description) }
        : {}),
    },
    dishes,
    safeCount: dishes.filter((d) => d.safety.allowed).length,
    blockedCount: dishes.filter((d) => !d.safety.allowed).length,
  };
}

export interface CartView {
  cartId: string | null;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: City;
    openHours: string;
    isOpenNow: boolean;
    etaMinutes: number | null;
  } | null;
  items: Array<{
    dishId: string;
    name: string;
    vegType: "veg" | "egg" | "nonveg";
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    quantity: number;
    unitPricePaise: number;
    unitPriceRupees: number;
    lineTotalPaise: number;
    lineTotalRupees: number;
    safety: {
      allowed: boolean;
      code: string | null;
      blockingReasons: string[];
      disclaimer: string;
    };
  }>;
  pricing: OrderPricingBreakdown & {
    subtotalRupees: number;
    deliveryFeeRupees: number;
    packagingFeeRupees: number;
    taxRupees: number;
    totalRupees: number;
  };
}

function toPricingDto(pricing: OrderPricingBreakdown) {
  return {
    ...pricing,
    subtotalRupees: pricing.subtotalPaise / 100,
    deliveryFeeRupees: pricing.deliveryFeePaise / 100,
    packagingFeeRupees: pricing.packagingFeePaise / 100,
    taxRupees: pricing.taxPaise / 100,
    totalRupees: pricing.totalPaise / 100,
  };
}

export async function viewCartForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
): Promise<CartView> {
  const now = deps.getNow();
  const [cart] = await deps.db
    .select()
    .from(schema.carts)
    .where(eq(schema.carts.userId, user.id))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    return {
      cartId: cart?.id ?? null,
      version: cart?.version ?? 1,
      restaurant: null,
      items: [],
      pricing: toPricingDto(calculateOrderPricing([])),
    };
  }

  const [rest] = await deps.db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, cart.restaurantId))
    .limit(1);

  const rows = await deps.db
    .select({
      cartItem: schema.cartItems,
      dish: schema.dishes,
    })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .where(eq(schema.cartItems.cartId, cart.id))
    .orderBy(asc(schema.cartItems.createdAt), asc(schema.dishes.id));

  if (rows.length === 0 || !rest) {
    return {
      cartId: cart.id,
      version: cart.version,
      restaurant: null,
      items: [],
      pricing: toPricingDto(calculateOrderPricing([])),
    };
  }

  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const etaMinutes = calculateEtaMinutes(
    maxPrep,
    { lat: rest.lat, lng: rest.lng },
    { lat: user.lat, lng: user.lng },
    deps.etaOptions,
  );

  const items = rows.map(({ cartItem, dish }) => {
    const safety = checkDish(user, dish);
    const lineTotalPaise = dish.pricePaise * cartItem.quantity;
    return {
      dishId: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: safety.normalizedDishAllergens,
      quantity: cartItem.quantity,
      unitPricePaise: dish.pricePaise,
      unitPriceRupees: dish.pricePaise / 100,
      lineTotalPaise,
      lineTotalRupees: lineTotalPaise / 100,
      safety: {
        allowed: safety.allowed,
        code: safety.code,
        blockingReasons: safety.blockingReasons,
        disclaimer: safety.disclaimer,
      },
    };
  });

  const pricing = calculateOrderPricing(
    items.map((i) => ({ unitPricePaise: i.unitPricePaise, quantity: i.quantity })),
  );

  return {
    cartId: cart.id,
    version: cart.version,
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city as City,
      openHours: rest.openHours,
      isOpenNow: isRestaurantOpen({ isOpen: rest.isOpen, openHours: rest.openHours }, now),
      etaMinutes,
    },
    items,
    pricing: toPricingDto(pricing),
  };
}

export async function getLocalOpenSuggestions(
  db: AnyPgDb,
  city: string,
  now: Date,
  limit = 3,
): Promise<LocalRestaurantSuggestion[]> {
  const rows = await db
    .select({
      id: schema.restaurants.id,
      name: schema.restaurants.name,
      cuisine: schema.restaurants.cuisine,
      isOpen: schema.restaurants.isOpen,
      openHours: schema.restaurants.openHours,
    })
    .from(schema.restaurants)
    .where(eq(schema.restaurants.city, city))
    .orderBy(sql`${schema.restaurants.rating} DESC`, asc(schema.restaurants.id))
    .limit(20);
  return rows
    .filter((r) => isRestaurantOpen({ isOpen: r.isOpen, openHours: r.openHours }, now))
    .slice(0, limit)
    .map((r) => ({ id: r.id, name: r.name, cuisine: r.cuisine }));
}

export async function addToCartForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
  input: { dishId: string; quantity: number; replaceCart?: boolean },
): Promise<CartView> {
  const now = deps.getNow();
  const [dishRow] = await deps.db
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.id, input.dishId))
    .limit(1);

  if (!dishRow) {
    throw new TwiggyDomainError(
      "DISH_NOT_FOUND",
      `Dish "${input.dishId}" was not found.`,
      "Call get_menu on an open restaurant to choose a valid dish ID.",
    );
  }

  const [restRow] = await deps.db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, dishRow.restaurantId))
    .limit(1);

  if (!restRow) {
    throw new TwiggyDomainError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${dishRow.restaurantId}" was not found.`,
      "Choose a dish from an available restaurant.",
    );
  }

  // 0. Enforce same-city delivery guardrail before adding to cart
  if (!isSameCity(user.city, restRow.city)) {
    const localSuggestions = await getLocalOpenSuggestions(deps.db, user.city, now);
    throw createOutOfCityError({
      restaurantName: restRow.name,
      restaurantId: restRow.id,
      restaurantCity: restRow.city,
      userCity: user.city,
      localSuggestions,
    });
  }

  // 1. Check open hours in IST + is_open flag
  if (!isRestaurantOpen({ isOpen: restRow.isOpen, openHours: restRow.openHours }, now)) {
    throw new TwiggyDomainError(
      "RESTAURANT_CLOSED",
      `${restRow.name} (${restRow.id}) is currently closed (hours: ${restRow.openHours} IST).`,
      "Search for another open restaurant using search_restaurants.",
      { restaurantId: restRow.id, openHours: restRow.openHours },
    );
  }

  // 2. Single authoritative fail-closed guardrail check
  const safety = checkDish(user, dishRow);
  if (!safety.allowed && safety.code) {
    throw new TwiggyDomainError(
      safety.code,
      `${dishRow.name} cannot be added: ${safety.blockingReasons.join(" ")}`,
      "Choose a safe dish matching your diet and allergen restrictions via get_menu.",
      {
        dishId: dishRow.id,
        conflictingAllergens: safety.conflictingAllergens,
        disclaimer: safety.disclaimer,
      },
    );
  }

  await deps.db.transaction(async (tx) => {
    let [cart] = await tx
      .select()
      .from(schema.carts)
      .where(eq(schema.carts.userId, user.id))
      .limit(1);

    if (!cart) {
      [cart] = await tx
        .insert(schema.carts)
        .values({
          userId: user.id,
          restaurantId: restRow.id,
          version: 1,
          updatedAt: now,
        })
        .returning();
    } else if (cart.restaurantId && cart.restaurantId !== restRow.id) {
      const existingItems = await tx
        .select({ id: schema.cartItems.id })
        .from(schema.cartItems)
        .where(eq(schema.cartItems.cartId, cart.id))
        .limit(1);
      if (existingItems.length > 0 && !input.replaceCart) {
        throw new TwiggyDomainError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart already contains items from restaurant ${cart.restaurantId}. One restaurant per cart is allowed.`,
          "Ask the user for consent, then call add_to_cart with replaceCart: true to switch restaurants.",
          { currentRestaurantId: cart.restaurantId, requestedRestaurantId: restRow.id },
        );
      }
      await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
    }

    const existingLine = await tx
      .select()
      .from(schema.cartItems)
      .where(
        and(
          eq(schema.cartItems.cartId, cart!.id),
          eq(schema.cartItems.dishId, dishRow.id),
        ),
      )
      .limit(1);

    if (existingLine[0]) {
      const nextQty = Math.min(50, existingLine[0].quantity + input.quantity);
      await tx
        .update(schema.cartItems)
        .set({ quantity: nextQty })
        .where(eq(schema.cartItems.id, existingLine[0].id));
    } else {
      await tx.insert(schema.cartItems).values({
        cartId: cart!.id,
        dishId: dishRow.id,
        quantity: input.quantity,
      });
    }

    await tx
      .update(schema.carts)
      .set({
        restaurantId: restRow.id,
        version: sql`${schema.carts.version} + 1`,
        updatedAt: now,
      })
      .where(eq(schema.carts.id, cart!.id));
  });

  return viewCartForUser(deps, user);
}

export async function updateCartItemForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
  input: { dishId: string; quantity: number },
): Promise<CartView> {
  const now = deps.getNow();

  await deps.db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(schema.carts)
      .where(eq(schema.carts.userId, user.id))
      .limit(1);

    if (!cart) {
      throw new TwiggyDomainError(
        "CART_ITEM_NOT_FOUND",
        "Your cart is empty.",
        "Call add_to_cart to add a dish first.",
      );
    }

    const [item] = await tx
      .select()
      .from(schema.cartItems)
      .where(
        and(
          eq(schema.cartItems.cartId, cart.id),
          eq(schema.cartItems.dishId, input.dishId),
        ),
      )
      .limit(1);

    if (!item) {
      throw new TwiggyDomainError(
        "CART_ITEM_NOT_FOUND",
        `Dish "${input.dishId}" is not in your cart.`,
        "Call view_cart to inspect current cart item IDs.",
      );
    }

    if (input.quantity <= 0) {
      await tx.delete(schema.cartItems).where(eq(schema.cartItems.id, item.id));
    } else {
      // Re-verify open & dish safety on quantity increase too
      const [dish] = await tx
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, input.dishId))
        .limit(1);
      if (!dish) {
        throw new TwiggyDomainError(
          "DISH_NOT_FOUND",
          `Dish "${input.dishId}" no longer exists.`,
          "Remove it from your cart.",
        );
      }
      const [rest] = await tx
        .select()
        .from(schema.restaurants)
        .where(eq(schema.restaurants.id, dish.restaurantId))
        .limit(1);
      if (!rest || !isSameCity(user.city, rest.city)) {
        const localSuggestions = await getLocalOpenSuggestions(deps.db, user.city, now);
        throw createOutOfCityError({
          restaurantName: rest?.name ?? dish.restaurantId,
          restaurantId: rest?.id ?? dish.restaurantId,
          restaurantCity: rest?.city ?? "unknown",
          userCity: user.city,
          localSuggestions,
        });
      }
      const safety = checkDish(user, dish);
      if (!safety.allowed && safety.code) {
        throw new TwiggyDomainError(
          safety.code,
          `${dish.name} is blocked: ${safety.blockingReasons.join(" ")}`,
          "Remove this item from your cart (quantity: 0).",
        );
      }
      await tx
        .update(schema.cartItems)
        .set({ quantity: input.quantity })
        .where(eq(schema.cartItems.id, item.id));
    }

    const remaining = await tx
      .select({ id: schema.cartItems.id })
      .from(schema.cartItems)
      .where(eq(schema.cartItems.cartId, cart.id))
      .limit(1);

    await tx
      .update(schema.carts)
      .set({
        restaurantId: remaining.length === 0 ? null : cart.restaurantId,
        version: sql`${schema.carts.version} + 1`,
        updatedAt: now,
      })
      .where(eq(schema.carts.id, cart.id));
  });

  return viewCartForUser(deps, user);
}

export async function clearCartForUser(
  deps: CommerceServiceDeps,
  user: SafeUser,
): Promise<CartView> {
  const now = deps.getNow();
  await deps.db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(schema.carts)
      .where(eq(schema.carts.userId, user.id))
      .limit(1);
    if (!cart) return;
    await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
    await tx
      .update(schema.carts)
      .set({
        restaurantId: null,
        version: sql`${schema.carts.version} + 1`,
        updatedAt: now,
      })
      .where(eq(schema.carts.id, cart.id));
  });
  return viewCartForUser(deps, user);
}
