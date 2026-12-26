"use client";

import Link from "next/link";
import { formatRupees } from "@/lib/api";
import { getDishImage } from "@/lib/dish-images";
import type { CartView } from "@/lib/types";
import { DietBadge } from "./ChatCards";
import {
  IconCart,
  IconCheckCircle,
  IconLeaf,
  IconShieldCheck,
  IconUtensils,
  IconZap,
} from "./Icons";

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
 * The signature Live Order Ticket component (obsidian-plum glowing card).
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
      className="ticket-glow flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] shadow-[var(--shadow-ticket)]"
    >
      {/* Ticket header matching reference top bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--plum-text)]/30 bg-[var(--plum-soft)] text-[var(--plum-text)]">
            <IconCart className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-bold text-[var(--text)]">
              Live Order Ticket
            </h2>
            {cart?.restaurant && (
              <p className="truncate text-[11px] tabular-nums text-[var(--text-muted)]">
                {cart.restaurant.name} · ~{cart.restaurant.etaMinutes ?? "?"} min
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!hasItems && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--leaf)]/45 bg-[var(--leaf-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--leaf-text)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--leaf-dot)]" aria-hidden="true" />
              Live
            </span>
          )}
          {hasItems && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onClear()}
              className="rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] transition hover:border-[var(--chilli)] hover:text-[var(--chilli-text)] disabled:opacity-50"
            >
              Clear
            </button>
          )}
          {onCloseSheet && (
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Close order ticket"
              className="rounded-lg border border-[var(--border-strong)] px-2 py-1 text-xs font-semibold text-[var(--text)]"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {!hasItems ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3 text-center">
          <div className="my-auto flex flex-col items-center">
            {/* Glowing radiating cart tile from reference images */}
            <div className="relative flex h-14 w-14 items-center justify-center">
              <svg
                aria-hidden="true"
                viewBox="0 0 88 88"
                className="pointer-events-none absolute -top-1.5 -right-1.5 h-6 w-6 text-[var(--plum-text)] opacity-80"
                fill="none"
                stroke="currentColor"
                strokeWidth="4"
                strokeLinecap="round"
              >
                <path d="M18 32L32 18" />
                <path d="M36 44L58 34" />
                <path d="M46 66L66 64" />
              </svg>
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#fb923c]/35 bg-gradient-to-br from-[#4a200d] to-[#231008] text-[#fed7aa] shadow-[0_0_28px_-4px_rgba(249,115,22,0.5)]">
                <IconCart className="h-5 w-5" />
              </span>
            </div>

            <p className="mt-2 font-display text-base font-bold text-[var(--text)]">
              Your ticket is empty
            </p>
            <p className="mt-0.5 max-w-[260px] text-[11px] leading-snug text-[var(--text-muted)]">
              Pick a dish from Genie or Browse to get started.
            </p>

            {/* 3 check rows from reference image #6 */}
            <ul className="mt-2.5 w-full space-y-1 text-left text-[11px] text-[var(--text-muted)]">
              <li className="flex items-start gap-2">
                <IconCheckCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--plum-text)]" />
                <span>We check diet &amp; allergen rules from your profile</span>
              </li>
              <li className="flex items-start gap-2">
                <IconCheckCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--plum-text)]" />
                <span>Real-time availability from the restaurant</span>
              </li>
              <li className="flex items-start gap-2">
                <IconCheckCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--plum-text)]" />
                <span>Estimated delivery time and total cost</span>
              </li>
            </ul>

            <Link
              href="/browse"
              onClick={onCloseSheet}
              className="btn-plum mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white transition"
            >
              <IconUtensils className="h-3.5 w-3.5" />
              <span>Browse Dishes</span>
            </Link>

            {/* 3-icon trust strip from reference image #1 */}
            <div className="mt-2.5 grid w-full grid-cols-3 gap-1.5 border-t border-[var(--border)] pt-2 text-[10px] font-medium text-[var(--text-muted)]">
              <div className="flex flex-col items-center gap-0.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--plum-text)]">
                  <IconShieldCheck className="h-3.5 w-3.5" />
                </span>
                <span>Allergen-checked</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--leaf-text)]">
                  <IconLeaf className="h-3.5 w-3.5" />
                </span>
                <span>Matches your diet</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--plum-text)]">
                  <IconZap className="h-3.5 w-3.5" />
                </span>
                <span>Real-time pricing</span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <ul className="min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto px-4 py-1">
            {cart!.items.map((item) => (
              <li key={item.dishId} className="py-3">
                <div className="flex items-start gap-3">
                  <img
                    src={getDishImage(item.name)}
                    alt=""
                    width={44}
                    height={44}
                    className="h-11 w-11 shrink-0 rounded-xl border border-[var(--border-strong)] object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <DietBadge vegType={item.vegType} jainFriendly={item.jainFriendly} />
                      <span className="tabular-nums text-sm font-bold text-[var(--text)]">
                        {formatRupees(item.lineTotalPaise)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-[var(--text)]">
                      {item.name}
                    </p>
                    <p
                      className={`mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium ${
                        item.safety.allowed ? "text-[var(--leaf-text)]" : "text-[var(--chilli-text)]"
                      }`}
                    >
                      <IconShieldCheck className="h-3 w-3 shrink-0" />
                      <span>
                        {item.safety.allowed
                          ? "Diet and allergen check passed"
                          : "Blocked by safety profile"}
                      </span>
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                        {formatRupees(item.unitPricePaise)} ·{" "}
                        {item.spiceLevel > 0 ? `Spice ${item.spiceLevel}/5` : "Mild"}
                      </span>
                      <div className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-input)] px-1 py-0.5">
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
                className={`rounded-full border px-2 py-0.5 ${
                  allChecksPassed
                    ? "border-[var(--leaf)]/40 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                    : "border-[var(--chilli)]/40 bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                }`}
              >
                {allChecksPassed ? "✓ Diet & allergens" : "✕ Check blocked"}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  cart!.restaurant?.isOpenNow
                    ? "border-[var(--leaf)]/40 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                    : "border-[var(--chilli)]/40 bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                }`}
              >
                {cart!.restaurant?.isOpenNow ? "✓ Open" : "✕ Closed"}
              </span>
              {needsHighValue && (
                <span className="rounded-full border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] px-2 py-0.5 text-[var(--turmeric-text)]">
                  ▲ 2-step confirm (&gt;₹2,000)
                </span>
              )}
            </div>

            {needsHighValue && (
              <p className="mt-2 rounded-xl border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] p-2 text-[11px] font-medium text-[var(--turmeric-text)]">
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
                  className="w-full rounded-xl bg-[var(--leaf)] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-105 disabled:opacity-50"
                >
                  {confirmLabel}
                </button>
              ) : (
                onPreview && (
                  <button
                    type="button"
                    disabled={busy || !allChecksPassed || !cart!.restaurant?.isOpenNow}
                    onClick={() => void onPreview()}
                    className="btn-plum w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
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
