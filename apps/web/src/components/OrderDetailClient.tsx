"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { API_BASE_URL, ApiClientError, apiFetch, formatRupees } from "@/lib/api";
import type { OrderDetail } from "@/lib/types";

const LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export function OrderDetailClient() {
  const params = useParams<{ id?: string }>();
  const [fallbackId, setFallbackId] = useState<string>("");
  useEffect(() => {
    if ((!params?.id || params.id === "view") && typeof window !== "undefined") {
      const seg = window.location.pathname.split("/").filter(Boolean)[1] ?? "";
      setFallbackId(seg === "view" ? new URLSearchParams(window.location.search).get("id") ?? "" : seg);
    }
  }, [params?.id]);
  const id = params?.id && params.id !== "view" ? params.id : fallbackId;
  const { user, loading } = useAuth();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!user || !id) return;
    try {
      const data = await apiFetch<OrderDetail>(`/api/orders/${id}`);
      setOrder(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load order.");
    }
  }, [user, id]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    if (!user || !id) return;
    const es = new EventSource(`${API_BASE_URL}/api/orders/${id}/events`, {
      withCredentials: true,
    });
    es.onopen = () => setSseConnected(true);
    es.addEventListener("order_update", () => {
      void loadOrder();
    });
    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, [user, id, loadOrder]);

  const handleCancel = async () => {
    if (!order) return;
    try {
      const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Cancelled by user" }),
      });
      setOrder(updated);
    } catch (err) {
      setError(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Cancel failed.");
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) return <div className="py-16 text-center text-sm"><Link href="/login" className="text-[var(--accent)] underline">Log in</Link></div>;
  if (!order) return <div className="py-16 text-center text-sm text-red-400">{error ?? "Loading order…"}</div>;

  const activeIdx = LIFECYCLE.indexOf(order.status);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/orders" className="text-xs text-[var(--text-muted)] hover:text-white">
            ← All orders
          </Link>
          <h1 className="mt-1 text-xl font-bold text-white">
            {order.restaurantName} · <span className="font-mono text-base text-[var(--accent)]">#{order.id.slice(0, 8)}</span>
          </h1>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs">
          <span className={`h-2 w-2 rounded-full ${sseConnected ? "bg-emerald-400" : "bg-amber-400"}`} />
          {sseConnected ? "Live SSE" : "Reconnecting…"}
        </span>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-semibold text-white">{order.status}</p>
          <p className="text-sm text-[var(--text-muted)]">
            ETA ~{order.etaMinutes} min
            {order.delayedExtraMinutes > 0 && (
              <span className="ml-2 text-amber-400">(+{order.delayedExtraMinutes}m delay)</span>
            )}
          </p>
        </div>

        {order.status !== "CANCELLED" && (
          <ol className="mt-4 grid grid-cols-5 gap-2 text-[10px]">
            {LIFECYCLE.map((stage, idx) => (
              <li
                key={stage}
                className={`rounded-lg border px-2 py-2 text-center font-medium ${
                  idx <= activeIdx
                    ? "border-[var(--safe)]/40 bg-emerald-500/15 text-emerald-300"
                    : "border-[var(--border)] bg-[#0f1115] text-neutral-500"
                }`}
              >
                {stage.replace(/_/g, " ")}
              </li>
            ))}
          </ol>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          {order.status !== "DELIVERED" && order.status !== "CANCELLED" && (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/demo-delay`, {
                    method: "POST",
                    body: JSON.stringify({ delayMinutes: 20 }),
                  });
                  setOrder(updated);
                } catch (err) {
                  setError(err instanceof ApiClientError ? err.message : "Could not simulate delay.");
                }
              }}
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
            >
              Demo: Delay +20 min (S4)
            </button>
          )}
          {order.canCancel && (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
            >
              Cancel Order
            </button>
          )}
        </div>

        {order.delayedExtraMinutes > 0 && order.status !== "DELIVERED" && order.status !== "CANCELLED" && (
          <div role="status" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
            <p className="font-semibold">Genie Rescue: Your order is running {order.delayedExtraMinutes} min late.</p>
            <p className="mt-1 text-amber-200/90">
              Updated ETA: ~{order.etaMinutes} min. Nothing will be cancelled or reordered unless you explicitly choose below.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-lg bg-black/30 px-3 py-1.5 text-emerald-300">
                Option 1: Keep waiting (no action needed)
              </span>
              {order.canCancel ? (
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  className="rounded-lg bg-red-500/20 px-3 py-1.5 font-semibold text-red-200 hover:bg-red-500/30"
                >
                  Option 2: Confirm Cancel
                </button>
              ) : (
                <span className="rounded-lg bg-black/30 px-3 py-1.5 text-neutral-400">
                  Cancellation unavailable in {order.status}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
          <h2 className="text-sm font-semibold text-white">Items & Total</h2>
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {order.items.map((i) => (
              <li key={i.dishId} className="flex justify-between py-2 text-neutral-200">
                <span>{i.quantity}× {i.name}</span>
                <span>{formatRupees(i.lineTotalPaise)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t border-[var(--border)] pt-2 text-[var(--text-muted)]">
            <div className="flex justify-between"><span>Delivery</span><span>{formatRupees(order.deliveryFeePaise)}</span></div>
            <div className="flex justify-between"><span>Packaging</span><span>{formatRupees(order.packagingFeePaise)}</span></div>
            <div className="flex justify-between"><span>GST (5%)</span><span>{formatRupees(order.taxPaise)}</span></div>
            <div className="flex justify-between pt-1 text-sm font-bold text-white"><span>Total</span><span>{formatRupees(order.totalPaise)}</span></div>
          </div>
          <p className="mt-3 text-[10px] text-neutral-500">{order.disclaimer}</p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
          <h2 className="text-sm font-semibold text-white">Timeline</h2>
          <ul className="mt-3 space-y-2.5">
            {order.events.map((ev) => (
              <li key={ev.seq} className="border-l-2 border-[var(--accent)] pl-3">
                <p className="font-semibold text-white">{ev.status}</p>
                <p className="text-neutral-300">{ev.message}</p>
                <p className="text-[10px] text-neutral-500">
                  {new Date(ev.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
