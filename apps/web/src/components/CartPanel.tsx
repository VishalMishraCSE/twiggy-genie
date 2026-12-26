"use client";

import { formatRupees } from "@/lib/api";
import type { CartView } from "@/lib/types";

interface CartPanelProps {
  cart: CartView | null;
  fsmState?: string;
  busy?: boolean;
  onUpdateQty: (dishId: string, quantity: number) => Promise<void>;
  onClear: () => Promise<void>;
  onPreview?: () => Promise<void>;
  onConfirm?: () => Promise<void>;
}

export function CartPanel({
  cart,
  fsmState,
  busy = false,
  onUpdateQty,
  onClear,
  onPreview,
  onConfirm,
}: CartPanelProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);
  const awaitingYes = fsmState === "awaiting_yes" || fsmState === "awaiting_second_yes";

  return (
    <aside
      aria-label="Live cart"
      className="flex h-full flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Live Cart</h2>
          <p className="text-xs text-[var(--text-muted)]">
            {cart?.restaurant
              ? `${cart.restaurant.name} · ETA ~${cart.restaurant.etaMinutes ?? "?"} min`
              : "Empty — add a safe dish"}
          </p>
        </div>
        {hasItems && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onClear()}
            className="text-xs text-[var(--text-muted)] hover:text-red-400 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      {!hasItems ? (
        <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <p className="text-sm text-[var(--text-muted)]">Your cart is empty.</p>
          <p className="mt-1 text-xs text-neutral-500">
            Ask Genie for something spicy, Jain, or dairy-free — or browse restaurants.
          </p>
        </div>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-[var(--border)] overflow-y-auto py-2">
            {cart!.items.map((item) => (
              <li key={item.dishId} className="py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {formatRupees(item.unitPricePaise)} ·{" "}
                      <span className="uppercase">{item.vegType}</span>
                      {item.jainFriendly ? " · Jain" : ""}
                      {item.spiceLevel > 0 ? ` · Spice ${item.spiceLevel}/5` : ""}
                    </p>
                    <span
                      className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        item.safety.allowed
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-red-500/15 text-red-400"
                      }`}
                    >
                      {item.safety.allowed ? "✓ Safe check passed" : item.safety.code}
                    </span>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="text-sm font-semibold text-white">
                      {formatRupees(item.lineTotalPaise)}
                    </span>
                    <div className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-1 py-0.5">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${item.name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dishId, item.quantity - 1)}
                        className="h-5 w-5 rounded text-xs text-white hover:bg-neutral-700 disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="w-5 text-center text-xs font-medium text-white">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${item.name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dishId, item.quantity + 1)}
                        className="h-5 w-5 rounded text-xs text-white hover:bg-neutral-700 disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-1.5 border-t border-[var(--border)] pt-3 text-xs">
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
            <div className="flex justify-between border-t border-[var(--border)] pt-2 text-sm font-bold text-white">
              <span>Total</span>
              <span>{formatRupees(cart!.pricing.totalPaise)}</span>
            </div>

            {cart!.pricing.needsHighValueConfirmation && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                Above ₹2,000: Genie requires two separate confirmations before ordering.
              </p>
            )}

            <p className="pt-1 text-[10px] leading-snug text-neutral-500">
              Based on the restaurant&apos;s listed ingredients; cross-contamination cannot be ruled out.
            </p>

            <div className="flex flex-col gap-2 pt-2">
              {awaitingYes && onConfirm ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onConfirm()}
                  className="w-full rounded-xl bg-[var(--safe)] px-4 py-2.5 text-sm font-semibold text-neutral-950 transition hover:brightness-110 disabled:opacity-50"
                >
                  {fsmState === "awaiting_second_yes"
                    ? "Confirm Final Order (2/2)"
                    : "Confirm Order"}
                </button>
              ) : (
                onPreview && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onPreview()}
                    className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Preview Order with Genie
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
