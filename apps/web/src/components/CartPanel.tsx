"use client";

import { formatRupees } from "@/lib/api";
import { DietBadge } from "./ChatCards";
import type { CartView } from "@/lib/types";

interface CartPanelProps {
  cart: CartView | null;
  fsmState?: string;
  hasPendingConfirmation?: boolean;
  awaitingHighValue?: boolean;
  busy?: boolean;
  onUpdateQty: (dishId: string, quantity: number) => Promise<void>;
  onClear: () => Promise<void>;
  onPreview?: () => Promise<void>;
  onConfirm?: () => Promise<void>;
  onCloseSheet?: () => void;
}

/**
 * The signature Live Order Ticket component.
 * Safety rule: NEVER skips preview and explicit confirmation, including the
 * second confirmation above ₹2,000.
 */
export function CartPanel({
  cart,
  fsmState = "browsing",
  hasPendingConfirmation = false,
  awaitingHighValue = false,
  busy = false,
  onUpdateQty,
  onClear,
  onPreview,
  onConfirm,
  onCloseSheet,
}: CartPanelProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);
  const allChecksPassed = hasItems && cart!.items.every((i) => i.safety.allowed);
  const needsHighValue = Boolean(cart?.pricing.needsHighValueConfirmation);
  const canConfirmNow =
    Boolean(onConfirm) &&
    (fsmState === "awaiting_second_yes" ||
      (fsmState === "awaiting_yes" && (hasPendingConfirmation || awaitingHighValue)));

  const confirmLabel =
    fsmState === "awaiting_second_yes"
      ? "Confirm Final Order (2/2)"
      : awaitingHighValue
        ? "Confirm Step 1 of 2 (Above ₹2,000)"
        : "Confirm & Place Order";

  return (
    <aside
      aria-label="Live order ticket"
      className="flex h-full flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-ticket)] shadow-[var(--shadow-ticket)]"
    >
      {/* Ticket header */}
      <div className="ticket-edge flex items-start justify-between gap-2 px-4 pt-4 pb-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--plum-text)]">
            Live Order Ticket
          </p>
          <h2 className="mt-0.5 truncate font-display text-base font-bold text-[var(--text)]">
            {cart?.restaurant ? cart.restaurant.name : "No items yet"}
          </h2>
          <p className="text-xs tabular-nums text-[var(--text-muted)]">
            {cart?.restaurant
              ? `ETA ~${cart.restaurant.etaMinutes ?? "?"} min · ${cart.restaurant.isOpenNow ? "Open now" : "Closed"}`
              : "Pick a dish from Genie or Browse"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {hasItems && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onClear()}
              className="rounded-md border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition hover:border-[var(--chilli)] hover:text-[var(--chilli-text)] disabled:opacity-50"
            >
              Clear
            </button>
          )}
          {onCloseSheet && (
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Close order ticket"
              className="rounded-md border border-[var(--border)] px-2 py-1 text-xs font-semibold text-[var(--text)]"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {!hasItems ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          <span
            aria-hidden="true"
            className="flex h-12 w-12 items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-elevated)] font-display text-lg text-[var(--plum-text)]"
          >
            ₹
          </span>
          <p className="mt-3 font-display text-sm font-semibold text-[var(--text)]">
            Your ticket is empty
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Ask Genie for something spicy, veg, or dairy-free — every item you add is checked against your profile in code.
          </p>
        </div>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-[var(--border)] overflow-y-auto px-4 py-1">
            {cart!.items.map((item) => (
              <li key={item.dishId} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <DietBadge vegType={item.vegType} jainFriendly={item.jainFriendly} />
                    <p className="mt-1 text-sm font-semibold text-[var(--text)]">{item.name}</p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                      {formatRupees(item.unitPricePaise)} ·{" "}
                      {item.spiceLevel > 0 ? `Spice ${item.spiceLevel}/5` : "Mild"}
                    </p>
                    <p
                      className={`mt-1 inline-flex items-center gap-1 text-[11px] font-medium ${
                        item.safety.allowed ? "text-[var(--leaf-text)]" : "text-[var(--chilli-text)]"
                      }`}
                    >
                      <span aria-hidden="true">{item.safety.allowed ? "✓" : "✕"}</span>
                      <span>
                        {item.safety.allowed
                          ? "Diet and allergen check passed"
                          : "Blocked by safety profile"}
                      </span>
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="tabular-nums text-sm font-bold text-[var(--text)]">
                      {formatRupees(item.lineTotalPaise)}
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-1 py-0.5">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${item.name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dishId, item.quantity - 1)}
                        className="flex h-6 w-6 items-center justify-center rounded text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-elevated)] disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="w-5 text-center tabular-nums text-xs font-semibold text-[var(--text)]">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${item.name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dishId, item.quantity + 1)}
                        className="flex h-6 w-6 items-center justify-center rounded text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-elevated)] disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {/* Perforated bill section */}
          <div className="border-t border-dashed border-[var(--border-strong)] px-4 pt-3 pb-4 text-xs">
            <div className="space-y-1.5 tabular-nums">
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Subtotal</span>
                <span>{formatRupees(cart!.pricing.subtotalPaise)}</span>
              </div>
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Delivery fee</span>
                <span>
                  {cart!.pricing.deliveryFeePaise === 0
                    ? "FREE"
                    : formatRupees(cart!.pricing.deliveryFeePaise)}
                </span>
              </div>
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Packaging fee</span>
                <span>{formatRupees(cart!.pricing.packagingFeePaise)}</span>
              </div>
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>GST (5%)</span>
                <span>{formatRupees(cart!.pricing.taxPaise)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--border)] pt-2 font-display text-base font-bold text-[var(--text)]">
                <span>Total</span>
                <span>{formatRupees(cart!.pricing.totalPaise)}</span>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] font-medium">
              <span
                className={`rounded-full px-2 py-0.5 ${
                  allChecksPassed
                    ? "bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                    : "bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                }`}
              >
                {allChecksPassed ? "✓ Diet & allergens" : "✕ Check blocked"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 ${
                  cart!.restaurant?.isOpenNow
                    ? "bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                    : "bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                }`}
              >
                {cart!.restaurant?.isOpenNow ? "✓ Open" : "✕ Closed"}
              </span>
              {needsHighValue && (
                <span className="rounded-full bg-[var(--turmeric-soft)] px-2 py-0.5 text-[var(--turmeric-text)]">
                  ▲ 2-step confirm (&gt;₹2,000)
                </span>
              )}
            </div>

            {needsHighValue && (
              <p className="mt-2 rounded-lg border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] p-2 text-[11px] font-medium text-[var(--turmeric-text)]">
                Above ₹2,000: Genie requires two separate confirmations before placing this order.
              </p>
            )}

            <p className="mt-2 text-[10px] leading-snug text-[var(--text-muted)]">
              Uses the restaurant&apos;s listed ingredients; cross-contamination can&apos;t be ruled out.
            </p>

            <div className="mt-3 flex flex-col gap-2">
              {canConfirmNow ? (
                <button
                  type="button"
                  disabled={busy || !allChecksPassed || !cart!.restaurant?.isOpenNow}
                  onClick={() => void onConfirm!()}
                  className="w-full rounded-xl bg-[var(--leaf)] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
                >
                  {confirmLabel}
                </button>
              ) : (
                onPreview && (
                  <button
                    type="button"
                    disabled={busy || !allChecksPassed || !cart!.restaurant?.isOpenNow}
                    onClick={() => void onPreview()}
                    className="w-full rounded-xl bg-[var(--plum)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--plum-hover)] disabled:opacity-50"
                  >
                    Preview Order
                  </button>
                )
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
