import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { CONFIRMATION_TTL_MS } from "./constants.js";

/** Generates a 256-bit unguessable opaque token suitable for bearer auth or confirmations. */
export function generateOpaqueToken(prefix = ""): string {
  const random = randomBytes(32).toString("base64url");
  return prefix ? `${prefix}_${random}` : random;
}

/** Computes a deterministic SHA-256 hex digest for storing tokens safely at rest. */
export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/** Constant-time comparison between a raw token and its stored SHA-256 hex digest. */
export function verifyTokenHash(rawToken: string, storedHash: string): boolean {
  if (!rawToken || !storedHash || !/^[0-9a-f]{64}$/i.test(storedHash)) {
    return false;
  }
  const candidate = Buffer.from(hashToken(rawToken), "hex");
  const expected = Buffer.from(storedHash, "hex");
  if (candidate.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(candidate, expected);
}

/** Computes expiration timestamp (default 10 minutes from now). */
export function computeConfirmationExpiry(
  now: Date = new Date(),
  ttlMs: number = CONFIRMATION_TTL_MS,
): Date {
  return new Date(now.getTime() + ttlMs);
}

export interface ConfirmationRecordLike {
  userId: string;
  cartVersion: number;
  totalPaise: number;
  expiresAt: Date;
  consumedAt: Date | null;
  orderId: string | null;
}

export type ConfirmationValidationOutcome =
  | { status: "valid" }
  | { status: "idempotent_replay"; orderId: string }
  | {
      status: "invalid";
      code:
        | "CONFIRMATION_INVALID"
        | "CONFIRMATION_EXPIRED"
        | "CONFIRMATION_ALREADY_USED"
        | "CART_CHANGED";
      message: string;
      nextStep: string;
    };

/**
 * Pure confirmation validation logic reused by the transactional place_order service.
 * Note: idempotent replay is checked ONLY for the owning user when an order was already created.
 */
export function evaluateConfirmation(
  record: ConfirmationRecordLike | null,
  params: {
    userId: string;
    cartVersion: number;
    totalPaise: number;
    now: Date;
  },
): ConfirmationValidationOutcome {
  if (!record || record.userId !== params.userId) {
    return {
      status: "invalid",
      code: "CONFIRMATION_INVALID",
      message: "Confirmation id is invalid or does not belong to this user.",
      nextStep: "Call preview_order to obtain a valid confirmation id.",
    };
  }

  if (record.consumedAt !== null) {
    if (record.orderId) {
      return { status: "idempotent_replay", orderId: record.orderId };
    }
    return {
      status: "invalid",
      code: "CONFIRMATION_ALREADY_USED",
      message: "This confirmation id has already been consumed.",
      nextStep: "Call view_cart or preview_order if you want to place a new order.",
    };
  }

  if (record.expiresAt.getTime() <= params.now.getTime()) {
    return {
      status: "invalid",
      code: "CONFIRMATION_EXPIRED",
      message: "This confirmation id has expired (valid for 10 minutes).",
      nextStep: "Call preview_order again to review fresh prices and get a new confirmation id.",
    };
  }

  if (
    record.cartVersion !== params.cartVersion ||
    record.totalPaise !== params.totalPaise
  ) {
    return {
      status: "invalid",
      code: "CART_CHANGED",
      message: "Your cart or order total changed after this preview was generated.",
      nextStep: "Call preview_order again to review the updated total and get a new confirmation id.",
    };
  }

  return { status: "valid" };
}
