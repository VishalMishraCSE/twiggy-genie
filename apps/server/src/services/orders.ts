import {
  ALLERGEN_SAFETY_DISCLAIMER,
  TwiggyDomainError,
  buildOrderSchedule,
  calculateEtaMinutes,
  calculateOrderPricing,
  canCancelOrder,
  checkBudget,
  checkDish,
  computeConfirmationExpiry,
  createOutOfCityError,
  delayOrderSchedule,
  evaluateConfirmation,
  formatPaise,
  generateOpaqueToken,
  getNextTransitionAt,
  hashToken,
  isRestaurantOpen,
  isSameCity,
  rupeesToPaise,
  type City,
  type OrderSchedule,
  type OrderStatus,
} from "@twiggy/core";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import type { AnyPgDb, SafeUser } from "./auth.js";
import { getLocalOpenSuggestions, type CommerceServiceDeps } from "./commerce.js";
import type { OrderEventBus } from "./event-bus.js";

export interface OrderServiceDeps extends CommerceServiceDeps {
  simulatorSpeedMultiplier: number;
  eventBus: OrderEventBus;
}

export interface PreviewOrderParams {
  acknowledgeHighValue?: boolean;
  acknowledgeOverBudget?: boolean;
  requestBudgetRupees?: number;
}

function toOrderDto(
  order: typeof schema.orders.$inferSelect,
  restaurantName: string,
  items: Array<typeof schema.orderItems.$inferSelect>,
  events: Array<typeof schema.orderEvents.$inferSelect>,
) {
  return {
    id: order.id,
    restaurantId: order.restaurantId,
    restaurantName,
    status: order.status as OrderStatus,
    canCancel: canCancelOrder(order.status as OrderStatus),
    subtotalPaise: order.subtotalPaise,
    subtotalRupees: order.subtotalPaise / 100,
    deliveryFeePaise: order.deliveryFeePaise,
    deliveryFeeRupees: order.deliveryFeePaise / 100,
    packagingFeePaise: order.packagingFeePaise,
    packagingFeeRupees: order.packagingFeePaise / 100,
    taxPaise: order.taxPaise,
    taxRupees: order.taxPaise / 100,
    totalPaise: order.totalPaise,
    totalRupees: order.totalPaise / 100,
    deliveryAddress: order.deliveryAddress,
    etaMinutes: order.etaMinutes,
    delayedExtraMinutes: order.delayedExtraMinutes,
    cancelReason: order.cancelReason,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    nextTransitionAt: order.nextTransitionAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: items.map((i) => ({
      dishId: i.dishId,
      name: i.dishNameSnapshot,
      unitPricePaise: i.unitPricePaise,
      unitPriceRupees: i.unitPricePaise / 100,
      quantity: i.quantity,
      lineTotalPaise: i.lineTotalPaise,
      lineTotalRupees: i.lineTotalPaise / 100,
      safety: i.safetySnapshotJson,
    })),
    events: events.map((e) => ({
      seq: e.seq,
      status: e.status,
      message: e.message,
      createdAt: e.createdAt.toISOString(),
    })),
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}

export async function previewOrderForUser(
  deps: OrderServiceDeps,
  user: SafeUser,
  params: PreviewOrderParams = {},
) {
  const now = deps.getNow();
  const [cart] = await deps.db
    .select()
    .from(schema.carts)
    .where(eq(schema.carts.userId, user.id))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    throw new TwiggyDomainError(
      "CART_EMPTY",
      "Your cart is empty.",
      "Search for a safe dish and call add_to_cart before previewing an order.",
    );
  }

  const [rest] = await deps.db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, cart.restaurantId))
    .limit(1);

  if (!rest) {
    throw new TwiggyDomainError(
      "RESTAURANT_NOT_FOUND",
      "The restaurant for your cart no longer exists.",
      "Clear your cart and select a new restaurant.",
    );
  }

  if (!isSameCity(user.city, rest.city)) {
    const localSuggestions = await getLocalOpenSuggestions(deps.db, user.city, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: user.city,
      localSuggestions,
    });
  }

  if (!isRestaurantOpen({ isOpen: rest.isOpen, openHours: rest.openHours }, now)) {
    throw new TwiggyDomainError(
      "RESTAURANT_CLOSED",
      `${rest.name} (${rest.id}) is currently closed (hours: ${rest.openHours} IST).`,
      "Choose dishes from an open restaurant instead.",
      { restaurantId: rest.id, openHours: rest.openHours },
    );
  }

  const rows = await deps.db
    .select({
      cartItem: schema.cartItems,
      dish: schema.dishes,
    })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .where(eq(schema.cartItems.cartId, cart.id))
    .orderBy(asc(schema.cartItems.createdAt), asc(schema.dishes.id));

  if (rows.length === 0) {
    throw new TwiggyDomainError(
      "CART_EMPTY",
      "Your cart is empty.",
      "Call add_to_cart before previewing an order.",
    );
  }

  // Re-run fail-closed guardrail check for EVERY item
  const checkedItems = rows.map(({ cartItem, dish }) => {
    const safety = checkDish(user, dish);
    if (!safety.allowed && safety.code) {
      throw new TwiggyDomainError(
        safety.code,
        `${dish.name} cannot be ordered: ${safety.blockingReasons.join(" ")}`,
        `Remove ${dish.name} (${dish.id}) using update_cart_item with quantity 0.`,
        { dishId: dish.id, conflictingAllergens: safety.conflictingAllergens },
      );
    }
    return {
      dish,
      quantity: cartItem.quantity,
      safety,
      lineTotalPaise: dish.pricePaise * cartItem.quantity,
    };
  });

  const pricing = calculateOrderPricing(
    checkedItems.map((i) => ({
      unitPricePaise: i.dish.pricePaise,
      quantity: i.quantity,
    })),
  );

  const maxPrep = Math.max(...checkedItems.map((i) => i.dish.prepMinutes));
  const etaMinutes = calculateEtaMinutes(
    maxPrep,
    { lat: rest.lat, lng: rest.lng },
    { lat: user.lat, lng: user.lng },
    deps.etaOptions,
  );

  const requestBudgetPaise =
    params.requestBudgetRupees !== undefined
      ? rupeesToPaise(params.requestBudgetRupees)
      : null;

  const budgetCheck = checkBudget({
    totalPaise: pricing.totalPaise,
    requestBudgetPaise,
    profileBudgetPaise: user.defaultBudgetPaise,
    acknowledgeOverBudget: params.acknowledgeOverBudget,
  });

  const basePreview = {
    cartVersion: cart.version,
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city as City,
      openHours: rest.openHours,
      etaMinutes,
    },
    deliveryAddress: user.address,
    items: checkedItems.map((i) => ({
      dishId: i.dish.id,
      name: i.dish.name,
      quantity: i.quantity,
      unitPricePaise: i.dish.pricePaise,
      unitPriceRupees: i.dish.pricePaise / 100,
      lineTotalPaise: i.lineTotalPaise,
      lineTotalRupees: i.lineTotalPaise / 100,
      checks: i.safety.checks,
    })),
    pricing: {
      ...pricing,
      subtotalRupees: pricing.subtotalPaise / 100,
      deliveryFeeRupees: pricing.deliveryFeePaise / 100,
      packagingFeeRupees: pricing.packagingFeePaise / 100,
      taxRupees: pricing.taxPaise / 100,
      totalRupees: pricing.totalPaise / 100,
    },
    budgetCheck,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };

  // High-value > ₹2,000 gate: DO NOT issue a confirmation id until acknowledged!
  if (pricing.needsHighValueConfirmation && !params.acknowledgeHighValue) {
    return {
      status: "needs_high_value_confirmation" as const,
      confirmationId: null,
      expiresAt: null,
      message: `This order totals ${formatPaise(pricing.totalPaise)}, which is above ₹2,000. Ask the human to explicitly confirm this high-value order before retrying preview_order with acknowledgeHighValue: true.`,
      nextStep:
        "Show the full breakdown to the human and ask for explicit high-value confirmation, then call preview_order with acknowledgeHighValue: true.",
      ...basePreview,
    };
  }

  // Budget gate: DO NOT issue a confirmation id if over budget without acknowledgement!
  if (!budgetCheck.ok) {
    return {
      status: "needs_budget_acknowledgement" as const,
      confirmationId: null,
      expiresAt: null,
      message: `${budgetCheck.reason} Ask the human before proceeding over budget.`,
      nextStep:
        "Ask the human to remove/swap items or confirm exceeding the budget, then call preview_order with acknowledgeOverBudget: true.",
      ...basePreview,
    };
  }

  const rawConfirmationId = generateOpaqueToken("cfm");
  const expiresAt = computeConfirmationExpiry(now);

  await deps.db.insert(schema.orderConfirmations).values({
    userId: user.id,
    tokenHash: hashToken(rawConfirmationId),
    cartVersion: cart.version,
    totalPaise: pricing.totalPaise,
    highValueAcked: pricing.needsHighValueConfirmation
      ? Boolean(params.acknowledgeHighValue)
      : false,
    expiresAt,
  });

  return {
    status: "ready_to_place" as const,
    confirmationId: rawConfirmationId,
    expiresAt: expiresAt.toISOString(),
    message: `Order preview ready (${formatPaise(pricing.totalPaise)}, ETA ~${etaMinutes} min). Ask the human to confirm before calling place_order.`,
    nextStep:
      "Ask the human for an explicit yes, then call place_order with this confirmationId within 10 minutes.",
    ...basePreview,
  };
}

export async function placeOrderForUser(
  deps: OrderServiceDeps,
  user: SafeUser,
  params: { confirmationId: string; acknowledgeOverBudget?: boolean },
) {
  const rawToken = params.confirmationId.trim();
  if (!rawToken) {
    throw new TwiggyDomainError(
      "CONFIRMATION_REQUIRED",
      "A valid confirmation id from preview_order is required to place an order.",
      "Call preview_order first and obtain human confirmation.",
    );
  }

  const tokenHash = hashToken(rawToken);
  const now = deps.getNow();

  const txResult = await deps.db.transaction(async (tx) => {
    // Lock confirmation row so concurrent place_order calls serialize atomically.
    const [conf] = await tx
      .select()
      .from(schema.orderConfirmations)
      .where(eq(schema.orderConfirmations.tokenHash, tokenHash))
      .for("update")
      .limit(1);

    if (!conf || conf.userId !== user.id) {
      throw new TwiggyDomainError(
        "CONFIRMATION_INVALID",
        "Confirmation id is invalid or does not belong to this user.",
        "Call preview_order to obtain a fresh confirmation id.",
      );
    }

    // Idempotent replay: same user re-submitting a consumed confirmation returns the exact same order.
    if (conf.consumedAt !== null) {
      if (conf.orderId) {
        return { replayOrderId: conf.orderId, createdOrderId: null };
      }
      throw new TwiggyDomainError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation id has already been used.",
        "Call view_cart or preview_order for a new order.",
      );
    }

    const [cart] = await tx
      .select()
      .from(schema.carts)
      .where(eq(schema.carts.userId, user.id))
      .for("update")
      .limit(1);

    if (!cart || !cart.restaurantId) {
      throw new TwiggyDomainError(
        "CART_EMPTY",
        "Your cart is empty.",
        "Add items to your cart and call preview_order again.",
      );
    }

    const [rest] = await tx
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, cart.restaurantId))
      .limit(1);

    if (!rest) {
      throw new TwiggyDomainError(
        "RESTAURANT_NOT_FOUND",
        "The restaurant in your cart no longer exists.",
        "Clear your cart and choose another restaurant.",
      );
    }

    if (!isSameCity(user.city, rest.city)) {
      const localSuggestions = await getLocalOpenSuggestions(tx as unknown as AnyPgDb, user.city, now);
      throw createOutOfCityError({
        restaurantName: rest.name,
        restaurantId: rest.id,
        restaurantCity: rest.city,
        userCity: user.city,
        localSuggestions,
      });
    }

    // Re-check restaurant open hours inside the transaction!
    if (!isRestaurantOpen({ isOpen: rest.isOpen, openHours: rest.openHours }, now)) {
      throw new TwiggyDomainError(
        "RESTAURANT_CLOSED",
        `${rest.name} (${rest.id}) is currently closed (hours: ${rest.openHours} IST).`,
        "Choose an open restaurant instead.",
      );
    }

    const rows = await tx
      .select({
        cartItem: schema.cartItems,
        dish: schema.dishes,
      })
      .from(schema.cartItems)
      .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
      .where(eq(schema.cartItems.cartId, cart.id))
      .orderBy(asc(schema.cartItems.createdAt), asc(schema.dishes.id));

    if (rows.length === 0) {
      throw new TwiggyDomainError(
        "CART_EMPTY",
        "Your cart is empty.",
        "Add items to your cart and call preview_order again.",
      );
    }

    // Re-check every dish guardrail inside the transaction (in case profile or dish data changed).
    const checkedItems = rows.map(({ cartItem, dish }) => {
      const safety = checkDish(user, dish);
      if (!safety.allowed && safety.code) {
        throw new TwiggyDomainError(
          safety.code,
          `${dish.name} is blocked: ${safety.blockingReasons.join(" ")}`,
          `Remove ${dish.name} (${dish.id}) and call preview_order again.`,
        );
      }
      return {
        dish,
        quantity: cartItem.quantity,
        safety,
        lineTotalPaise: dish.pricePaise * cartItem.quantity,
      };
    });

    const pricing = calculateOrderPricing(
      checkedItems.map((i) => ({
        unitPricePaise: i.dish.pricePaise,
        quantity: i.quantity,
      })),
    );

    const validation = evaluateConfirmation(conf, {
      userId: user.id,
      cartVersion: cart.version,
      totalPaise: pricing.totalPaise,
      now,
    });

    if (validation.status === "idempotent_replay") {
      return { replayOrderId: validation.orderId, createdOrderId: null };
    }
    if (validation.status === "invalid") {
      throw new TwiggyDomainError(
        validation.code,
        validation.message,
        validation.nextStep,
      );
    }

    // Defense-in-depth high-value & budget re-verification
    if (pricing.needsHighValueConfirmation && !conf.highValueAcked) {
      throw new TwiggyDomainError(
        "HIGH_VALUE_ACK_REQUIRED",
        "Orders above ₹2,000 require high-value confirmation acknowledgement.",
        "Call preview_order with acknowledgeHighValue: true after asking the human.",
      );
    }

    const budgetCheck = checkBudget({
      totalPaise: pricing.totalPaise,
      profileBudgetPaise: user.defaultBudgetPaise,
      acknowledgeOverBudget: params.acknowledgeOverBudget,
    });
    if (!budgetCheck.ok) {
      throw new TwiggyDomainError(
        "BUDGET_EXCEEDED",
        budgetCheck.reason ?? "Order exceeds budget.",
        "Confirm over-budget acknowledgement with the human or trim items.",
      );
    }

    const maxPrep = Math.max(...checkedItems.map((i) => i.dish.prepMinutes));
    const etaMinutes = calculateEtaMinutes(
      maxPrep,
      { lat: rest.lat, lng: rest.lng },
      { lat: user.lat, lng: user.lng },
      deps.etaOptions,
    );

    const schedule = buildOrderSchedule(now, deps.simulatorSpeedMultiplier);
    const nextTransitionAt = getNextTransitionAt("PLACED", schedule);

    const [createdOrder] = await tx
      .insert(schema.orders)
      .values({
        userId: user.id,
        restaurantId: rest.id,
        status: "PLACED",
        subtotalPaise: pricing.subtotalPaise,
        deliveryFeePaise: pricing.deliveryFeePaise,
        packagingFeePaise: pricing.packagingFeePaise,
        taxPaise: pricing.taxPaise,
        totalPaise: pricing.totalPaise,
        deliveryAddress: user.address,
        deliveryLat: user.lat,
        deliveryLng: user.lng,
        etaMinutes,
        delayedExtraMinutes: 0,
        confirmationTokenHash: tokenHash,
        scheduleJson: schedule as unknown as Record<string, string>,
        nextTransitionAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!createdOrder) {
      throw new TwiggyDomainError(
        "INTERNAL_ERROR",
        "Failed to create order.",
        "Retry place_order with the same confirmation id.",
      );
    }

    await tx.insert(schema.orderItems).values(
      checkedItems.map((i) => ({
        orderId: createdOrder.id,
        dishId: i.dish.id,
        dishNameSnapshot: i.dish.name,
        unitPricePaise: i.dish.pricePaise,
        quantity: i.quantity,
        lineTotalPaise: i.lineTotalPaise,
        safetySnapshotJson: {
          allowed: true,
          checks: i.safety.checks,
          allergens: i.safety.normalizedDishAllergens,
          disclaimer: i.safety.disclaimer,
        },
      })),
    );

    await tx.insert(schema.orderEvents).values({
      seq: 1,
      orderId: createdOrder.id,
      status: "PLACED",
      message: `Order placed at ${rest.name}. Estimated delivery in ${etaMinutes} min.`,
      createdAt: now,
    });

    // Atomically mark confirmation consumed & bind to orderId
    await tx
      .update(schema.orderConfirmations)
      .set({ consumedAt: now, orderId: createdOrder.id })
      .where(eq(schema.orderConfirmations.id, conf.id));

    // Clear cart & bump version
    await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
    await tx
      .update(schema.carts)
      .set({
        restaurantId: null,
        version: sql`${schema.carts.version} + 1`,
        updatedAt: now,
      })
      .where(eq(schema.carts.id, cart.id));

    return {
      replayOrderId: null,
      createdOrderId: createdOrder.id,
      restaurantName: rest.name,
      etaMinutes,
    };
  });

  const targetOrderId = txResult.createdOrderId ?? txResult.replayOrderId!;
  const orderDto = await trackOrderForUser(deps, user, targetOrderId);

  if (txResult.createdOrderId) {
    deps.eventBus.publish({
      seq: 1,
      orderId: orderDto.id,
      userId: user.id,
      status: orderDto.status,
      message: `Order placed at ${orderDto.restaurantName}. Estimated delivery in ${orderDto.etaMinutes} min.`,
      etaMinutes: orderDto.etaMinutes,
      delayedExtraMinutes: 0,
      createdAt: orderDto.createdAt,
    });
  }

  return {
    idempotentReplay: Boolean(txResult.replayOrderId),
    order: orderDto,
  };
}

export async function trackOrderForUser(
  deps: OrderServiceDeps,
  user: SafeUser,
  orderId: string,
) {
  // Always scope by authenticated userId! Never leak existence of another user's order.
  const rows = await deps.db
    .select({
      order: schema.orders,
      restaurantName: schema.restaurants.name,
    })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id))
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id)))
    .limit(1);

  const match = rows[0];
  if (!match) {
    throw new TwiggyDomainError(
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`,
      "Check the order ID and try again.",
    );
  }

  const items = await deps.db
    .select()
    .from(schema.orderItems)
    .where(eq(schema.orderItems.orderId, orderId))
    .orderBy(asc(schema.orderItems.dishId));

  const events = await deps.db
    .select()
    .from(schema.orderEvents)
    .where(eq(schema.orderEvents.orderId, orderId))
    .orderBy(asc(schema.orderEvents.seq));

  return toOrderDto(match.order, match.restaurantName, items, events);
}

export async function listOrdersForUser(deps: OrderServiceDeps, user: SafeUser) {
  const rows = await deps.db
    .select({
      order: schema.orders,
      restaurantName: schema.restaurants.name,
    })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id))
    .where(eq(schema.orders.userId, user.id))
    .orderBy(desc(schema.orders.createdAt))
    .limit(50);

  return rows.map((r) => ({
    id: r.order.id,
    restaurantId: r.order.restaurantId,
    restaurantName: r.restaurantName,
    status: r.order.status as OrderStatus,
    canCancel: canCancelOrder(r.order.status as OrderStatus),
    totalPaise: r.order.totalPaise,
    totalRupees: r.order.totalPaise / 100,
    etaMinutes: r.order.etaMinutes,
    delayedExtraMinutes: r.order.delayedExtraMinutes,
    createdAt: r.order.createdAt.toISOString(),
  }));
}

export async function cancelOrderForUser(
  deps: OrderServiceDeps,
  user: SafeUser,
  orderId: string,
  reason?: string,
) {
  const now = deps.getNow();

  const updated = await deps.db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(schema.orders)
      .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id)))
      .for("update")
      .limit(1);

    if (!order) {
      throw new TwiggyDomainError(
        "ORDER_NOT_FOUND",
        `Order "${orderId}" was not found for your account.`,
        "Check the order ID and try again.",
      );
    }

    if (!canCancelOrder(order.status as OrderStatus)) {
      throw new TwiggyDomainError(
        "CANCEL_NOT_ALLOWED",
        `Order is already ${order.status} and cannot be cancelled (cancellation is allowed only in PLACED or ACCEPTED).`,
        "Use track_order to follow your delivery progress.",
        { currentStatus: order.status },
      );
    }

    const [seqRow] = await tx
      .select({ maxSeq: sql<number>`coalesce(max(${schema.orderEvents.seq}), 0)` })
      .from(schema.orderEvents)
      .where(eq(schema.orderEvents.orderId, order.id));
    const nextSeq = Number(seqRow?.maxSeq ?? 0) + 1;
    const msg = reason
      ? `Order cancelled by user: ${reason}`
      : "Order cancelled by user.";

    await tx
      .update(schema.orders)
      .set({
        status: "CANCELLED",
        cancelReason: reason ?? "Cancelled by user",
        cancelledAt: now,
        nextTransitionAt: null,
        updatedAt: now,
      })
      .where(eq(schema.orders.id, order.id));

    await tx.insert(schema.orderEvents).values({
      seq: nextSeq,
      orderId: order.id,
      status: "CANCELLED",
      message: msg,
      createdAt: now,
    });

    return { nextSeq, msg, etaMinutes: order.etaMinutes, delayedExtraMinutes: order.delayedExtraMinutes };
  });

  const orderDto = await trackOrderForUser(deps, user, orderId);
  deps.eventBus.publish({
    seq: updated.nextSeq,
    orderId: orderDto.id,
    userId: user.id,
    status: "CANCELLED",
    message: updated.msg,
    etaMinutes: updated.etaMinutes,
    delayedExtraMinutes: updated.delayedExtraMinutes,
    createdAt: now.toISOString(),
  });
  return orderDto;
}

/** Demo control: shifts remaining order transitions forward (used by S4 Late Order Rescue). */
export async function delayOrderForUser(
  deps: OrderServiceDeps,
  user: SafeUser,
  orderId: string,
  delayMinutes: number,
) {
  const now = deps.getNow();
  const safeDelay = Math.max(1, Math.min(120, Math.round(delayMinutes)));

  const update = await deps.db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(schema.orders)
      .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id)))
      .for("update")
      .limit(1);
    if (!order) {
      throw new TwiggyDomainError(
        "ORDER_NOT_FOUND",
        `Order "${orderId}" was not found.`,
        "Check the order ID.",
      );
    }
    if (order.status === "DELIVERED" || order.status === "CANCELLED") {
      throw new TwiggyDomainError(
        "INVALID_ORDER_TRANSITION",
        `Cannot delay a ${order.status} order.`,
        "Select an active order.",
      );
    }
    const schedule = delayOrderSchedule(
      order.status as OrderStatus,
      order.scheduleJson as unknown as OrderSchedule,
      safeDelay,
    );
    const nextTransitionAt = getNextTransitionAt(order.status as OrderStatus, schedule);
    const nextDelayedExtra = order.delayedExtraMinutes + safeDelay;
    const nextEta = order.etaMinutes + safeDelay;

    const [seqRow] = await tx
      .select({ maxSeq: sql<number>`coalesce(max(${schema.orderEvents.seq}), 0)` })
      .from(schema.orderEvents)
      .where(eq(schema.orderEvents.orderId, order.id));
    const nextSeq = Number(seqRow?.maxSeq ?? 0) + 1;
    const msg = `Kitchen reported a ${safeDelay}-minute delay. Updated ETA: ${nextEta} min.`;

    await tx
      .update(schema.orders)
      .set({
        scheduleJson: schedule as unknown as Record<string, string>,
        nextTransitionAt,
        delayedExtraMinutes: nextDelayedExtra,
        etaMinutes: nextEta,
        updatedAt: now,
      })
      .where(eq(schema.orders.id, order.id));

    await tx.insert(schema.orderEvents).values({
      seq: nextSeq,
      orderId: order.id,
      status: order.status,
      message: msg,
      createdAt: now,
    });

    return { nextSeq, msg, nextEta, nextDelayedExtra, status: order.status };
  });

  deps.eventBus.publish({
    seq: update.nextSeq,
    orderId,
    userId: user.id,
    status: update.status,
    message: update.msg,
    etaMinutes: update.nextEta,
    delayedExtraMinutes: update.nextDelayedExtra,
    createdAt: now.toISOString(),
  });
  return trackOrderForUser(deps, user, orderId);
}

/** Helper to read order events after a seq cursor for SSE reconnect (`Last-Event-ID`). */
export async function getOrderEventsSince(
  db: AnyPgDb,
  userId: string,
  orderId: string,
  afterSeq: number,
) {
  const [order] = await db
    .select({ id: schema.orders.id, etaMinutes: schema.orders.etaMinutes, delayedExtraMinutes: schema.orders.delayedExtraMinutes })
    .from(schema.orders)
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, userId)))
    .limit(1);
  if (!order) {
    throw new TwiggyDomainError(
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`,
      "Check the order ID.",
    );
  }
  const events = await db
    .select()
    .from(schema.orderEvents)
    .where(
      and(
        eq(schema.orderEvents.orderId, orderId),
        sql`${schema.orderEvents.seq} > ${afterSeq}`,
      ),
    )
    .orderBy(asc(schema.orderEvents.seq));

  return events.map((e) => ({
    seq: e.seq,
    orderId: e.orderId,
    userId,
    status: e.status,
    message: e.message,
    etaMinutes: order.etaMinutes,
    delayedExtraMinutes: order.delayedExtraMinutes,
    createdAt: e.createdAt.toISOString(),
  }));
}
