import {
  computeDueTransitions,
  getNextTransitionAt,
  type OrderSchedule,
  type OrderStatus,
} from "@twiggy/core";
import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import type { AnyPgDb } from "./auth.js";
import type { OrderEventBus } from "./event-bus.js";

const STAGE_MESSAGES: Record<string, string> = {
  ACCEPTED: "Restaurant accepted your order.",
  PREPARING: "Kitchen is preparing your dishes.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Order delivered. Enjoy your meal!",
};

/**
 * Advances all orders whose persisted `next_transition_at <= now`.
 * Survives server restarts seamlessly because transition timestamps live in PostgreSQL.
 */
export async function tickOrderSimulator(
  db: AnyPgDb,
  eventBus: OrderEventBus,
  now: Date = new Date(),
): Promise<number> {
  const dueOrders = await db
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(and(isNotNull(schema.orders.nextTransitionAt), lte(schema.orders.nextTransitionAt, now)))
    .limit(50);

  let advancedCount = 0;

  for (const row of dueOrders) {
    const published = await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, row.id))
        .for("update")
        .limit(1);
      if (!order || order.status === "DELIVERED" || order.status === "CANCELLED") {
        return [];
      }

      const schedule = order.scheduleJson as unknown as OrderSchedule;
      const dueStatuses = computeDueTransitions(order.status as OrderStatus, schedule, now);
      if (dueStatuses.length === 0) {
        return [];
      }

      const [seqRow] = await tx
        .select({ maxSeq: sql<number>`coalesce(max(${schema.orderEvents.seq}), 0)` })
        .from(schema.orderEvents)
        .where(eq(schema.orderEvents.orderId, order.id));
      let seq = Number(seqRow?.maxSeq ?? 0);

      const newEvents = [];
      for (const nextStatus of dueStatuses) {
        seq += 1;
        const message = STAGE_MESSAGES[nextStatus] ?? `Order moved to ${nextStatus}.`;
        const ts = new Date(schedule[nextStatus]);
        await tx.insert(schema.orderEvents).values({
          seq,
          orderId: order.id,
          status: nextStatus,
          message,
          createdAt: ts.getTime() <= now.getTime() ? ts : now,
        });
        newEvents.push({
          seq,
          orderId: order.id,
          userId: order.userId,
          status: nextStatus,
          message,
          etaMinutes: order.etaMinutes,
          delayedExtraMinutes: order.delayedExtraMinutes,
          createdAt: (ts.getTime() <= now.getTime() ? ts : now).toISOString(),
        });
      }

      const finalStatus = dueStatuses[dueStatuses.length - 1]!;
      const nextTransitionAt = getNextTransitionAt(finalStatus, schedule);

      await tx
        .update(schema.orders)
        .set({
          status: finalStatus,
          nextTransitionAt,
          updatedAt: now,
        })
        .where(eq(schema.orders.id, order.id));

      return newEvents;
    });

    for (const ev of published) {
      eventBus.publish(ev);
      advancedCount += 1;
    }
  }

  return advancedCount;
}

export function startSimulatorLoop(
  db: AnyPgDb,
  eventBus: OrderEventBus,
  getNow: () => Date,
  intervalMs = 2_000,
  onError?: (err: unknown) => void,
) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tickOrderSimulator(db, eventBus, getNow());
    } catch (err) {
      onError?.(err);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
