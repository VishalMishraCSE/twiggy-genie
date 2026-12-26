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
      <h1 className="text-xl font-bold text-white">Your Orders</h1>
      {orders.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--text-muted)]">
          No orders yet. Start one with <Link href="/" className="text-[var(--accent)] underline">Genie Chat</Link>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {orders.map((o) => (
            <Link
              key={o.id}
              href={`/orders/view?id=${o.id}`}
              className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-white">{o.restaurantName}</p>
                  <p className="font-mono text-[11px] text-[var(--text-muted)]">#{o.id.slice(0, 8)}</p>
                </div>
                <span className="rounded-full bg-[var(--surface-elevated)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent)]">
                  {o.status}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>ETA ~{o.etaMinutes} min</span>
                <span className="font-semibold text-white">{formatRupees(o.totalPaise)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
