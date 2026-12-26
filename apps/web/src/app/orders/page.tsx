"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, formatRupees } from "@/lib/api";
import type { OrderSummary } from "@/lib/types";

export default function OrdersPage() {
  const { user, loading } = useAuth();
  const [orders, setOrders] = useState<OrderSummary[]>([]);

  useEffect(() => {
    if (!user) return;
    void apiFetch<{ orders: OrderSummary[] }>("/api/orders").then((r) => setOrders(r.orders));
  }, [user]);

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="text-[var(--accent)] underline">log in</Link> to view your orders.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-[var(--text)]">Your Orders</h1>
      {orders.length === 0 ? (
        <div className="hero-wave-bg rounded-2xl border border-[var(--border-strong)] p-10 text-center text-sm text-[var(--text-muted)]">
          No orders yet. Start one with <Link href="/" className="font-semibold text-[var(--plum-text)] underline">Genie</Link>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {orders.map((o) => (
            <Link
              key={o.id}
              href={`/orders/view?id=${o.id}`}
              className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-card)] transition hover:border-[var(--plum-text)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-display text-sm font-bold text-[var(--text)]">{o.restaurantName}</p>
                  <p className="font-mono text-[11px] text-[var(--text-muted)]">#{o.id.slice(0, 8)}</p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    o.status === "DELIVERED"
                      ? "border-[var(--leaf)]/45 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                      : o.status === "CANCELLED"
                        ? "border-[var(--chilli)]/45 bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                        : "border-[var(--plum-text)]/40 bg-[var(--plum-soft)] text-[var(--plum-text)]"
                  }`}
                >
                  {o.status.replace(/_/g, " ")}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between text-xs tabular-nums text-[var(--text-muted)]">
                <span>{o.status === "CANCELLED" ? "Cancelled" : `ETA ~${o.etaMinutes} min`}</span>
                <span className="font-bold text-[var(--text)]">{formatRupees(o.totalPaise)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
