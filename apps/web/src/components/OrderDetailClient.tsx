"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { IconClock } from "@/components/Icons";
import { API_BASE_URL, ApiClientError, apiFetch, formatRupees } from "@/lib/api";
import type { OrderDetail } from "@/lib/types";

const LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

function formatCountdown(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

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
  const [streamStatus, setStreamStatus] = useState<"connecting" | "live" | "final">("connecting");
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const statusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    statusRef.current = order?.status;
  }, [order?.status]);

  const loadOrder = useCallback(async () => {
    if (!user || !id) return;
    try {
      const data = await apiFetch<OrderDetail>(`/api/orders/${id}`);
      setOrder(data);
      if (data.status === "DELIVERED" || data.status === "CANCELLED") {
        setStreamStatus("final");
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load order.");
    }
  }, [user, id]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    if (!order?.cancelWindowEndsAt || !order.canCancel) return;
    const timer = setInterval(() => {
      const nextNow = Date.now();
      setNowMs(nextNow);
      if (nextNow >= new Date(order.cancelWindowEndsAt!).getTime()) {
        void loadOrder();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [order?.cancelWindowEndsAt, order?.canCancel, loadOrder]);

  const isTerminal = order?.status === "DELIVERED" || order?.status === "CANCELLED";
  useEffect(() => {
    if (!user || !id || isTerminal) {
      if (isTerminal) setStreamStatus("final");
      return;
    }
    const es = new EventSource(`${API_BASE_URL}/api/orders/${id}/events`, {
      withCredentials: true,
    });
    es.onopen = () => setStreamStatus("live");
    es.addEventListener("heartbeat", (ev) => {
      setStreamStatus("live");
      try {
        const d = JSON.parse((ev as MessageEvent).data) as { status?: string };
        if (d.status && statusRef.current && d.status !== statusRef.current) void loadOrder();
      } catch {
        // ignore parse error
      }
    });
    es.addEventListener("order_update", () => {
      setStreamStatus("live");
      void loadOrder();
    });
    es.addEventListener("terminal", () => {
      setStreamStatus("final");
      es.close();
      void loadOrder();
    });
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) setStreamStatus("connecting");
    };
    return () => es.close();
  }, [user, id, isTerminal, loadOrder]);

  const handleCancel = async () => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Cancelled by user" }),
      });
      setOrder(updated);
      setConfirmCancelOpen(false);
      setStreamStatus("final");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Cancel failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSpeedUp = async () => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/demo-speed`, {
        method: "POST",
        body: JSON.stringify({ speedMultiplier: 4 }),
      });
      setOrder(updated);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not change demo speed.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  }
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        <Link href="/login" className="font-semibold text-[var(--plum-text)] underline">Log in</Link> to track orders.
      </div>
    );
  }
  if (!order) {
    return (
      <div className="py-16 text-center text-sm text-[var(--chilli-text)]">
        {error ?? "Loading order…"}
      </div>
    );
  }

  const activeIdx = LIFECYCLE.indexOf(order.status);
  const badge =
    order.status === "DELIVERED"
      ? { label: "Delivered", dot: "bg-[var(--leaf-dot)]", cls: "border-[var(--leaf)]/45 bg-[var(--leaf-soft)] text-[var(--leaf-text)]" }
      : order.status === "CANCELLED"
        ? { label: "Cancelled", dot: "bg-[var(--chilli)]", cls: "border-[var(--chilli)]/45 bg-[var(--chilli-soft)] text-[var(--chilli-text)]" }
        : streamStatus === "live"
          ? { label: "Live", dot: "bg-[var(--leaf-dot)]", cls: "border-[var(--leaf)]/45 bg-[var(--leaf-soft)] text-[var(--leaf-text)]" }
          : { label: "Connecting…", dot: "bg-[var(--turmeric)]", cls: "border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] text-[var(--turmeric-text)]" };

  const cancelRemainingMs =
    order.canCancel && order.cancelWindowEndsAt
      ? Math.max(0, new Date(order.cancelWindowEndsAt).getTime() - nowMs)
      : 0;
  const speedIs4x = (order.demoSpeedMultiplier ?? 1) >= 4;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/orders" className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]">
            ← All orders
          </Link>
          <h1 className="mt-1 font-display text-2xl font-bold text-[var(--text)]">
            {order.restaurantName} ·{" "}
            <span className="font-mono text-base text-[var(--plum-text)]">#{order.id.slice(0, 8)}</span>
          </h1>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${badge.cls}`}>
          <span className={`h-2 w-2 rounded-full ${badge.dot}`} aria-hidden="true" />
          {badge.label}
        </span>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-[var(--chilli)]/40 bg-[var(--chilli-soft)] p-3 text-xs font-medium text-[var(--chilli-text)]">
          {error}
        </p>
      )}

      <div className="hero-wave-bg rounded-2xl border border-[var(--border-strong)] p-5 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-xl font-bold text-[var(--text)]">
            {order.status.replace(/_/g, " ")}
          </p>
          {order.status !== "CANCELLED" && (
            <p className="tabular-nums text-sm text-[var(--text-muted)]">
              ETA ~{order.etaMinutes} min
              {order.delayedExtraMinutes > 0 && (
                <span className="ml-2 font-medium text-[var(--turmeric-text)]">
                  (+{order.delayedExtraMinutes} min delay)
                </span>
              )}
            </p>
          )}
        </div>

        {order.status !== "CANCELLED" && (
          <ol className="mt-4 grid grid-cols-2 gap-2 text-[10px] sm:grid-cols-5">
            {LIFECYCLE.map((stage, idx) => (
              <li
                key={stage}
                className={`rounded-xl border px-2 py-2.5 text-center font-semibold ${
                  idx <= activeIdx
                    ? "border-[var(--leaf)]/50 bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                    : "border-[var(--border)] bg-[var(--surface-input)]/70 text-[var(--text-muted)]"
                }`}
              >
                {idx <= activeIdx ? `✓ ${stage.replace(/_/g, " ")}` : stage.replace(/_/g, " ")}
              </li>
            ))}
          </ol>
        )}

        {order.canCancel && order.cancelWindowEndsAt && (
          <p className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] px-3 py-2 text-xs font-medium text-[var(--turmeric-text)] tabular-nums">
            <IconClock className="h-4 w-4 shrink-0" />
            <span>
              Cancel available for <strong>{formatCountdown(cancelRemainingMs)}</strong> at {speedIs4x ? "4× demo speed" : "1× speed"} (while Placed or Accepted, per server schedule).
            </span>
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {order.canCancel && !confirmCancelOpen && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmCancelOpen(true)}
              className="rounded-xl border border-[var(--chilli)]/50 bg-[var(--chilli-soft)] px-4 py-2 text-xs font-semibold text-[var(--chilli-text)] transition hover:brightness-110 disabled:opacity-50"
            >
              Cancel Order
            </button>
          )}

          {order.canCancel && confirmCancelOpen && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--chilli)]/50 bg-[var(--chilli-soft)] p-2.5 text-xs">
              <span className="font-semibold text-[var(--chilli-text)]">Confirm cancellation?</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="rounded-lg bg-[var(--chilli)] px-3 py-1 font-semibold text-white hover:brightness-105 disabled:opacity-50"
              >
                Yes, Cancel Order
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 font-medium text-[var(--text)]"
              >
                Keep Order
              </button>
            </div>
          )}
        </div>

        {!isTerminal && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-dashed border-[var(--border-strong)] pt-4">
            <span className="rounded-md border border-[var(--plum-text)]/30 bg-[var(--plum-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--plum-text)]">
              Demo controls
            </span>
            <button
              type="button"
              disabled={busy || speedIs4x}
              onClick={() => void handleSpeedUp()}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--plum-text)] disabled:opacity-50"
            >
              {speedIs4x ? "Demo speed: 4× active" : "Speed up demo (4×)"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/demo-delay`, {
                    method: "POST",
                    body: JSON.stringify({ delayMinutes: 20 }),
                  });
                  setOrder(updated);
                } catch (err) {
                  setError(err instanceof ApiClientError ? err.message : "Could not simulate delay.");
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--turmeric-text)] hover:brightness-110 disabled:opacity-50"
            >
              Simulate +20 min delay
            </button>
          </div>
        )}

        {order.delayedExtraMinutes > 0 && !isTerminal && (
          <div role="status" className="mt-4 rounded-xl border border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] p-4 text-xs text-[var(--turmeric-text)]">
            <p className="font-semibold">
              Your order is running {order.delayedExtraMinutes} min late.
            </p>
            <p className="mt-1">
              Updated ETA: ~{order.etaMinutes} min. Nothing will be cancelled or reordered unless you confirm below.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-lg border border-[var(--leaf)]/40 bg-[var(--leaf-soft)] px-3 py-1.5 font-medium text-[var(--leaf-text)]">
                Option 1: Keep waiting
              </span>
              {order.canCancel ? (
                <button
                  type="button"
                  onClick={() => setConfirmCancelOpen(true)}
                  className="rounded-lg bg-[var(--chilli)] px-3 py-1.5 font-semibold text-white"
                >
                  Option 2: Cancel order
                </button>
              ) : (
                <span className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-[var(--text-muted)]">
                  Cancellation unavailable in {order.status.replace(/_/g, " ")}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 text-xs">
          <h2 className="font-display text-sm font-bold text-[var(--text)]">Order Bill</h2>
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {order.items.map((i) => (
              <li key={i.dishId} className="flex justify-between gap-2 py-2 text-[var(--text)]">
                <span>{i.quantity}× {i.name}</span>
                <span className="tabular-nums font-medium">{formatRupees(i.lineTotalPaise)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t border-dashed border-[var(--border-strong)] pt-2 tabular-nums text-[var(--text-muted)]">
            <div className="flex justify-between"><span>Delivery</span><span>{order.deliveryFeePaise === 0 ? "FREE" : formatRupees(order.deliveryFeePaise)}</span></div>
            <div className="flex justify-between"><span>Packaging</span><span>{formatRupees(order.packagingFeePaise)}</span></div>
            <div className="flex justify-between"><span>GST (5%)</span><span>{formatRupees(order.taxPaise)}</span></div>
            <div className="flex justify-between pt-1 font-display text-sm font-bold text-[var(--text)]"><span>Total</span><span>{formatRupees(order.totalPaise)}</span></div>
          </div>
          <p className="mt-3 text-[10px] text-[var(--text-muted)]">{order.disclaimer}</p>
        </div>

        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 text-xs">
          <h2 className="font-display text-sm font-bold text-[var(--text)]">Timeline</h2>
          <ul className="mt-3 space-y-3 border-l border-[var(--border-strong)] pl-4">
            {order.events.map((ev) => (
              <li key={ev.seq} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute top-1 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-[var(--surface-card)] bg-[var(--leaf-dot)]"
                />
                <p className="font-semibold text-[var(--text)]">{ev.status.replace(/_/g, " ")}</p>
                <p className="text-[var(--text-muted)]">{ev.message}</p>
                <p className="tabular-nums text-[10px] text-[var(--text-muted)]">
                  {new Date(ev.createdAt).toLocaleTimeString()}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
