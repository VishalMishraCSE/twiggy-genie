"use client";

import Link from "next/link";
import { formatRupees } from "@/lib/api";
import { getCuisineImage, getDishImage } from "@/lib/dish-images";
import { getDietMark } from "@/lib/format";
import type { UiCardPayload } from "@/lib/types";
import {
  IconCart,
  IconChilli,
  IconClock,
  IconInfo,
  IconShieldCheck,
  IconStore,
} from "./Icons";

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
      ? "border-[var(--leaf)]/50 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
      : mark.tone === "egg"
        ? "border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] text-[var(--turmeric-text)]"
        : "border-[var(--chilli)]/50 bg-[var(--chilli-soft)] text-[var(--chilli-text)]";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${styles}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-1.5 w-1.5 rounded-full ${
          mark.tone === "veg"
            ? "bg-[var(--leaf-dot)]"
            : mark.tone === "egg"
              ? "bg-[var(--turmeric)]"
              : "bg-[var(--chilli)]"
        }`}
      />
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

  const hasDishes = cards.some((c) => c.kind === "dishes");
  const visible = hasDishes
    ? cards.filter((c) => c.kind !== "restaurants")
    : cards;

  return (
    <div className="mt-3 space-y-3">
      {visible.map((card, idx) => {
        if (card.kind === "dishes") {
          return (
            <div key={`dishes-${idx}`} className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                <IconStore className="h-4 w-4 text-[var(--plum-text)]" />
                <span>
                  From <strong className="font-semibold text-[var(--text)]">{card.restaurantName}</strong>
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {card.items.slice(0, 4).map((d) => (
                  <article
                    key={d.dishId}
                    className="flex items-center gap-3.5 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)]/95 p-3 shadow-[var(--shadow-card)] transition hover:border-[var(--plum-text)]/70"
                  >
                    <img
                      src={getDishImage(d.name)}
                      alt={d.name}
                      width={92}
                      height={92}
                      loading="lazy"
                      className="h-[88px] w-[88px] shrink-0 rounded-xl border border-[var(--border-strong)] object-cover sm:h-[92px] sm:w-[92px]"
                    />
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <DietBadge vegType={d.vegType} jainFriendly={d.jainFriendly} />
                          <span className="font-display text-base font-bold tabular-nums text-[var(--text)]">
                            {formatRupees(d.pricePaise)}
                          </span>
                        </div>
                        <p className="mt-1.5 truncate text-sm font-bold text-[var(--text)]">
                          {d.name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <IconChilli className="h-3.5 w-3.5 text-[#ef4444]" />
                            {d.spiceLevel > 0 ? `Spice ${d.spiceLevel}/5` : "Mild"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <IconClock className="h-3.5 w-3.5 opacity-80" />
                            ~{d.etaMinutes} min
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {onAddDish && (
                          <button
                            type="button"
                            disabled={busy || !d.allowed}
                            onClick={() => void onAddDish(d.dishId, d.name)}
                            className="btn-plum inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50"
                          >
                            <IconCart className="h-3.5 w-3.5" />
                            <span>{d.allowed ? "Add to ticket" : "Blocked"}</span>
                          </button>
                        )}
                        {onWhyDish && (
                          <button
                            type="button"
                            onClick={() => void onWhyDish(d.dishId)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)]/80 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] transition hover:border-[var(--plum-text)]"
                          >
                            <IconInfo className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            <span>Why?</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <IconShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--leaf-text)]" />
                <span>
                  Diet and allergen check passed · based on listed ingredients; cross-contamination cannot be ruled out.
                </span>
              </p>
            </div>
          );
        }

        if (card.kind === "restaurants") {
          return (
            <div key={`rests-${idx}`} className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {card.items.slice(0, 4).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onExploreRestaurant?.(r.name)}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-3 text-left transition hover:border-[var(--plum-text)]"
                >
                  <img
                    src={getCuisineImage(r.cuisine)}
                    alt={r.name}
                    width={52}
                    height={52}
                    loading="lazy"
                    className="h-[52px] w-[52px] shrink-0 rounded-xl border border-[var(--border-strong)] object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[var(--text)]">{r.name}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {r.cuisine} · ★ {r.rating}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums whitespace-nowrap">
                    <p className="text-xs font-semibold text-[var(--text)]">~{r.estimatedEtaMinutes} min</p>
                    <p className="text-[11px] font-medium text-[var(--leaf-text)]">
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
              className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-card)] p-4 text-xs shadow-[var(--shadow-card)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                <p className="font-display text-sm font-bold text-[var(--text)]">
                  Order Preview · {card.restaurantName}
                </p>
                {card.etaMinutes && (
                  <span className="inline-flex items-center gap-1 tabular-nums text-[var(--text-muted)]">
                    <IconClock className="h-3.5 w-3.5" />~{card.etaMinutes} min
                  </span>
                )}
              </div>
              <ul className="divide-y divide-[var(--border)] py-1.5">
                {card.items.map((item) => (
                  <li key={item.dishId} className="flex items-center justify-between gap-2 py-2">
                    <span className="flex items-center gap-2">
                      <img
                        src={getDishImage(item.name)}
                        alt=""
                        width={32}
                        height={32}
                        className="h-8 w-8 rounded-lg border border-[var(--border)] object-cover"
                      />
                      <DietBadge vegType={item.vegType} jainFriendly={item.jainFriendly} />
                      <span className="font-medium text-[var(--text)]">
                        {item.quantity}× {item.name}
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--text)]">
                      {formatRupees(item.lineTotalPaise)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 border-t border-dashed border-[var(--border-strong)] pt-2.5 tabular-nums text-[var(--text-muted)]">
                <div className="flex justify-between"><span>Subtotal</span><span>{formatRupees(card.pricing.subtotalPaise)}</span></div>
                <div className="flex justify-between"><span>Delivery</span><span>{card.pricing.deliveryFeePaise === 0 ? "FREE" : formatRupees(card.pricing.deliveryFeePaise)}</span></div>
                <div className="flex justify-between"><span>Packaging</span><span>{formatRupees(card.pricing.packagingFeePaise)}</span></div>
                <div className="flex justify-between"><span>GST (5%)</span><span>{formatRupees(card.pricing.taxPaise)}</span></div>
                <div className="flex justify-between pt-1.5 font-display text-sm font-bold text-[var(--text)]">
                  <span>Total</span><span>{formatRupees(card.pricing.totalPaise)}</span>
                </div>
              </div>
              {card.pricing.needsHighValueConfirmation && (
                <p className="mt-2.5 rounded-xl border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] px-3 py-2 text-[11px] font-medium text-[var(--turmeric-text)]">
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
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--leaf)]/45 bg-[var(--leaf-soft)] p-3.5 text-xs"
            >
              <div>
                <p className="font-display text-sm font-bold text-[var(--text)]">
                  {card.restaurantName} · {card.status.replace(/_/g, " ")}
                </p>
                <p className="mt-0.5 tabular-nums text-[var(--text-muted)]">
                  Total {formatRupees(card.totalPaise)}
                  {card.status !== "CANCELLED" ? ` · ETA ~${card.etaMinutes} min` : ""}
                </p>
              </div>
              <Link
                href={`/orders/view/?id=${card.orderId}`}
                className="btn-plum rounded-xl px-3.5 py-2 font-semibold text-white"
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
