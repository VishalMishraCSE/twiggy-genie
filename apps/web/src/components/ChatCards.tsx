"use client";

import Link from "next/link";
import { formatRupees } from "@/lib/api";
import { getDietMark } from "@/lib/format";
import type { UiCardPayload } from "@/lib/types";

interface ChatCardsProps {
  cards: UiCardPayload[];
  busy?: boolean;
  onAddDish?: (dishId: string, dishName: string) => Promise<void>;
  onWhyDish?: (dishId: string) => Promise<void>;
  onExploreRestaurant?: (restaurantName: string) => void;
}

export function DietBadge({ vegType, jainFriendly }: { vegType: string; jainFriendly?: boolean }) {
  const mark = getDietMark(vegType, jainFriendly);
  const styles =
    mark.tone === "veg"
      ? "border-[var(--leaf)]/40 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
      : mark.tone === "egg"
        ? "border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] text-[var(--turmeric-text)]"
        : "border-[var(--chilli)]/40 bg-[var(--chilli-soft)] text-[var(--chilli-text)]";

  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${styles}`}>
      <span aria-hidden="true">{mark.symbol}</span>
      <span>{mark.label}</span>
    </span>
  );
}

/**
 * Renders structured dish, restaurant, bill preview, and order status cards
 * strictly from server-side MCP tool results — never from model-drawn tables.
 */
export function ChatCards({
  cards,
  busy = false,
  onAddDish,
  onWhyDish,
  onExploreRestaurant,
}: ChatCardsProps) {
  if (!cards || cards.length === 0) return null;

  // Prefer dish cards over generic restaurant cards when both exist in the same turn,
  // while always keeping bill_preview and order_status cards visible.
  const hasDishes = cards.some((c) => c.kind === "dishes");
  const visible = hasDishes
    ? cards.filter((c) => c.kind !== "restaurants")
    : cards;

  return (
    <div className="mt-2.5 space-y-2.5">
      {visible.map((card, idx) => {
        if (card.kind === "dishes") {
          return (
            <div key={`dishes-${idx}`} className="space-y-1.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                From {card.restaurantName}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {card.items.slice(0, 4).map((d) => (
                  <article
                    key={d.dishId}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <DietBadge vegType={d.vegType} jainFriendly={d.jainFriendly} />
                        <span className="font-semibold tabular-nums text-sm text-[var(--text)]">
                          {formatRupees(d.pricePaise)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm font-semibold text-[var(--text)]">{d.name}</p>
                      <p className="mt-0.5 text-xs tabular-nums text-[var(--text-muted)]">
                        {d.spiceLevel > 0 ? `Spice ${d.spiceLevel}/5` : "Mild"} · ~{d.etaMinutes} min
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {onAddDish && (
                        <button
                          type="button"
                          disabled={busy || !d.allowed}
                          onClick={() => void onAddDish(d.dishId, d.name)}
                          className="flex-1 rounded-lg bg-[var(--plum)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--plum-hover)] disabled:opacity-50"
                        >
                          {d.allowed ? "Add to ticket" : "Blocked"}
                        </button>
                      )}
                      {onWhyDish && (
                        <button
                          type="button"
                          onClick={() => void onWhyDish(d.dishId)}
                          className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] transition hover:border-[var(--plum-text)] hover:text-[var(--text)]"
                        >
                          Why?
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">
                Diet and allergen check passed · based on listed ingredients; cross-contamination cannot be ruled out.
              </p>
            </div>
          );
        }

        if (card.kind === "restaurants") {
          return (
            <div key={`rests-${idx}`} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {card.items.slice(0, 4).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onExploreRestaurant?.(r.name)}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition hover:border-[var(--plum-text)]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--text)]">{r.name}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {r.cuisine} · ★ {r.rating}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-xs font-semibold text-[var(--text)]">~{r.estimatedEtaMinutes} min</p>
                    <p className="text-[11px] text-[var(--leaf-text)]">
                      from {formatRupees(r.minSafePricePaise)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          );
        }

        if (card.kind === "bill_preview") {
          return (
            <div
              key={`bill-${idx}`}
              className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-3 text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
                <p className="font-display text-sm font-semibold text-[var(--text)]">
                  Order Preview · {card.restaurantName}
                </p>
                {card.etaMinutes && (
                  <span className="tabular-nums text-[var(--text-muted)]">~{card.etaMinutes} min</span>
                )}
              </div>
              <ul className="divide-y divide-[var(--border)] py-1.5">
                {card.items.map((item) => (
                  <li key={item.dishId} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="flex items-center gap-2">
                      <DietBadge vegType={item.vegType} jainFriendly={item.jainFriendly} />
                      <span className="text-[var(--text)]">
                        {item.quantity}× {item.name}
                      </span>
                    </span>
                    <span className="tabular-nums font-medium text-[var(--text)]">
                      {formatRupees(item.lineTotalPaise)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 border-t border-dashed border-[var(--border-strong)] pt-2 tabular-nums text-[var(--text-muted)]">
                <div className="flex justify-between"><span>Subtotal</span><span>{formatRupees(card.pricing.subtotalPaise)}</span></div>
                <div className="flex justify-between"><span>Delivery</span><span>{card.pricing.deliveryFeePaise === 0 ? "FREE" : formatRupees(card.pricing.deliveryFeePaise)}</span></div>
                <div className="flex justify-between"><span>Packaging</span><span>{formatRupees(card.pricing.packagingFeePaise)}</span></div>
                <div className="flex justify-between"><span>GST (5%)</span><span>{formatRupees(card.pricing.taxPaise)}</span></div>
                <div className="flex justify-between pt-1 text-sm font-bold text-[var(--text)]">
                  <span>Total</span><span>{formatRupees(card.pricing.totalPaise)}</span>
                </div>
              </div>
              {card.pricing.needsHighValueConfirmation && (
                <p className="mt-2 rounded-lg bg-[var(--turmeric-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--turmeric-text)]">
                  Above ₹2,000: two separate confirmations required before ordering.
                </p>
              )}
            </div>
          );
        }

        if (card.kind === "order_status") {
          return (
            <div
              key={`order-${idx}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--leaf)]/40 bg-[var(--leaf-soft)] p-3 text-xs"
            >
              <div>
                <p className="font-display text-sm font-semibold text-[var(--text)]">
                  {card.restaurantName} · {card.status.replace(/_/g, " ")}
                </p>
                <p className="tabular-nums text-[var(--text-muted)]">
                  Total {formatRupees(card.totalPaise)} · ETA ~{card.etaMinutes} min
                </p>
              </div>
              <Link
                href={`/orders/view/?id=${card.orderId}`}
                className="rounded-lg bg-[var(--plum)] px-3 py-1.5 font-semibold text-white hover:bg-[var(--plum-hover)]"
              >
                Track order
              </Link>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}
