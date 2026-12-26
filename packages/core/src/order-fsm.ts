import {
  ACTIVE_LIFECYCLE_STATUSES,
  CANCELLABLE_ORDER_STATUSES,
  SIMULATOR_STAGE_DELAYS_MS,
  type OrderStatus,
} from "./constants.js";

export type ActiveLifecycleStatus = (typeof ACTIVE_LIFECYCLE_STATUSES)[number];

export interface OrderSchedule {
  PLACED: string;
  ACCEPTED: string;
  PREPARING: string;
  OUT_FOR_DELIVERY: string;
  DELIVERED: string;
}

const FORWARD_TRANSITIONS: Record<OrderStatus, ReadonlyArray<OrderStatus>> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** Returns true iff transitioning from `from` to `to` is legal. Forward-only. */
export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return FORWARD_TRANSITIONS[from].includes(to);
}

/** Approved cancellation policy: allowed only in PLACED and ACCEPTED. */
export function canCancelOrder(status: OrderStatus): boolean {
  return CANCELLABLE_ORDER_STATUSES.has(status);
}

/**
 * Computes persisted ISO timestamps for simulator progression so restarts resume accurately.
 * `speedMultiplier > 1` speeds up demos (e.g., 10 = 10x faster).
 */
export function buildOrderSchedule(
  placedAt: Date,
  speedMultiplier = 1,
): OrderSchedule {
  const factor =
    Number.isFinite(speedMultiplier) && speedMultiplier > 0
      ? speedMultiplier
      : 1;
  const t0 = placedAt.getTime();
  const d1 = Math.max(1_000, Math.round(SIMULATOR_STAGE_DELAYS_MS.PLACED_TO_ACCEPTED / factor));
  const d2 = Math.max(1_000, Math.round(SIMULATOR_STAGE_DELAYS_MS.ACCEPTED_TO_PREPARING / factor));
  const d3 = Math.max(
    1_000,
    Math.round(SIMULATOR_STAGE_DELAYS_MS.PREPARING_TO_OUT_FOR_DELIVERY / factor),
  );
  const d4 = Math.max(
    1_000,
    Math.round(SIMULATOR_STAGE_DELAYS_MS.OUT_FOR_DELIVERY_TO_DELIVERED / factor),
  );

  const t1 = t0 + d1;
  const t2 = t1 + d2;
  const t3 = t2 + d3;
  const t4 = t3 + d4;

  return {
    PLACED: new Date(t0).toISOString(),
    ACCEPTED: new Date(t1).toISOString(),
    PREPARING: new Date(t2).toISOString(),
    OUT_FOR_DELIVERY: new Date(t3).toISOString(),
    DELIVERED: new Date(t4).toISOString(),
  };
}

/**
 * Returns the due status progression between `currentStatus` and `now` based on persisted schedule.
 * Never moves backwards and never advances terminal orders (DELIVERED/CANCELLED).
 */
export function computeDueTransitions(
  currentStatus: OrderStatus,
  schedule: OrderSchedule,
  now: Date,
): ActiveLifecycleStatus[] {
  if (currentStatus === "DELIVERED" || currentStatus === "CANCELLED") {
    return [];
  }
  const idx = ACTIVE_LIFECYCLE_STATUSES.indexOf(currentStatus);
  if (idx === -1) return [];

  const nowMs = now.getTime();
  const due: ActiveLifecycleStatus[] = [];
  for (let i = idx + 1; i < ACTIVE_LIFECYCLE_STATUSES.length; i += 1) {
    const candidate = ACTIVE_LIFECYCLE_STATUSES[i]!;
    const targetMs = new Date(schedule[candidate]).getTime();
    if (Number.isFinite(targetMs) && nowMs >= targetMs) {
      due.push(candidate);
    } else {
      break;
    }
  }
  return due;
}

/** Returns the next scheduled transition timestamp, or null if terminal. */
export function getNextTransitionAt(
  status: OrderStatus,
  schedule: OrderSchedule,
): Date | null {
  if (status === "DELIVERED" || status === "CANCELLED") return null;
  const idx = ACTIVE_LIFECYCLE_STATUSES.indexOf(status);
  if (idx === -1 || idx >= ACTIVE_LIFECYCLE_STATUSES.length - 1) return null;
  const next = ACTIVE_LIFECYCLE_STATUSES[idx + 1]!;
  return new Date(schedule[next]);
}

/** Shifts all future (unreached) transitions forward by `delayMinutes` (used by S4 Late Order Rescue). */
export function delayOrderSchedule(
  currentStatus: OrderStatus,
  schedule: OrderSchedule,
  delayMinutes: number,
): OrderSchedule {
  const deltaMs = Math.max(0, Math.round(delayMinutes * 60_000));
  const idx =
    currentStatus === "CANCELLED"
      ? ACTIVE_LIFECYCLE_STATUSES.length
      : ACTIVE_LIFECYCLE_STATUSES.indexOf(currentStatus);

  const updated: OrderSchedule = { ...schedule };
  for (let i = idx + 1; i < ACTIVE_LIFECYCLE_STATUSES.length; i += 1) {
    const stage = ACTIVE_LIFECYCLE_STATUSES[i]!;
    updated[stage] = new Date(new Date(schedule[stage]).getTime() + deltaMs).toISOString();
  }
  return updated;
}

/**
 * Compresses ONLY remaining future (unreached) transitions by `speedMultiplier` (> 1).
 * Past/reached stage timestamps remain untouched, and every future transition stays strictly
 * after `now` and after the preceding stage — mathematically preventing skipped or reversed states.
 */
export function accelerateOrderSchedule(
  currentStatus: OrderStatus,
  schedule: OrderSchedule,
  now: Date,
  speedMultiplier = 4,
): OrderSchedule {
  if (currentStatus === "DELIVERED" || currentStatus === "CANCELLED") {
    return { ...schedule };
  }
  const factor =
    Number.isFinite(speedMultiplier) && speedMultiplier > 1
      ? Math.min(10, speedMultiplier)
      : 1;
  const idx = ACTIVE_LIFECYCLE_STATUSES.indexOf(currentStatus);
  if (idx === -1) return { ...schedule };

  const updated: OrderSchedule = { ...schedule };
  const nowMs = now.getTime();
  let cursorMs = nowMs;

  for (let i = idx + 1; i < ACTIVE_LIFECYCLE_STATUSES.length; i += 1) {
    const stage = ACTIVE_LIFECYCLE_STATUSES[i]!;
    const prevStage = ACTIVE_LIFECYCLE_STATUSES[i - 1]!;
    const origTargetMs = new Date(schedule[stage]).getTime();
    const origPrevMs = new Date(schedule[prevStage]).getTime();
    const rawIntervalMs =
      i === idx + 1
        ? Math.max(0, origTargetMs - nowMs)
        : Math.max(1_000, origTargetMs - origPrevMs);
    const scaledMs = Math.max(1_000, Math.round(rawIntervalMs / factor));
    cursorMs += scaledMs;
    updated[stage] = new Date(cursorMs).toISOString();
  }
  return updated;
}
