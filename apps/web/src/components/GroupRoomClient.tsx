"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { API_BASE_URL, ApiClientError, apiFetch, formatRupees } from "@/lib/api";

interface GroupView {
  groupId: string;
  title: string;
  city: string;
  status: string;
  expiresAt: string;
  restaurant: { id: string; name: string; cuisine: string; isOpenNow: boolean } | null;
  participants: Array<{
    id: string;
    name: string;
    diet: string;
    allergens: string[];
    spendingCapPaise: number | null;
    isHost: boolean;
  }>;
  items: Array<{
    id: string;
    participantId: string;
    dishId: string;
    dishName: string;
    quantity: number;
    lineTotalPaise: number;
  }>;
  split: {
    pricing: { totalPaise: number; deliveryFeePaise: number; packagingFeePaise: number; taxPaise: number };
    shares: Array<{ participantId: string; name: string; totalSharePaise: number; exceedsCap: boolean }>;
  };
  disclaimer: string;
}

export function GroupRoomClient() {
  const params = useParams<{ token?: string }>();
  const [fallbackToken, setFallbackToken] = useState<string>("");
  useEffect(() => {
    if ((!params?.token || params.token === "view") && typeof window !== "undefined") {
      const seg = window.location.pathname.split("/").filter(Boolean)[1] ?? "";
      setFallbackToken(seg === "view" ? new URLSearchParams(window.location.search).get("token") ?? "" : seg);
    }
  }, [params?.token]);
  const token = params?.token && params.token !== "view" ? params.token : fallbackToken;
  const { user } = useAuth();
  const [group, setGroup] = useState<GroupView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState("");
  const [guestDiet, setGuestDiet] = useState("veg");
  const [guestAllergens, setGuestAllergens] = useState("");
  const [guestCap, setGuestCap] = useState("");
  const [activePid, setActivePid] = useState("");
  const [dishId, setDishId] = useState("D0001");
  const [feedAllMsg, setFeedAllMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<GroupView>(`/api/groups/${token}`);
      setGroup(data);
      if (!activePid && data.participants[0]) setActivePid(data.participants[0].id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Group link unavailable.");
    }
  }, [token, activePid]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!token) return;
    const es = new EventSource(`${API_BASE_URL}/api/groups/${token}/events`);
    es.addEventListener("group_update", () => void load());
    return () => es.close();
  }, [token, load]);

  const join = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ participant: { id: string } }>(
        `/api/groups/${token}/participants`,
        {
          method: "POST",
          body: JSON.stringify({
            name: guestName || "Guest",
            diet: guestDiet,
            allergens: guestAllergens.split(",").map((s) => s.trim()).filter(Boolean),
            spendingCapRupees: guestCap.trim() ? Number(guestCap) : null,
          }),
        },
      );
      setActivePid(res.participant.id);
      setGuestName("");
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to join.");
    }
  };

  const addItem = async () => {
    setError(null);
    try {
      await apiFetch(`/api/groups/${token}/items`, {
        method: "POST",
        body: JSON.stringify({ participantId: activePid, dishId: dishId.trim(), quantity: 1 }),
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to add.");
    }
  };

  const runFeedAll = async () => {
    setFeedAllMsg(null);
    const res = await apiFetch<{ feasible: boolean; blockingConstraint?: string; solutions?: Array<{ restaurantName: string; pricing: { totalPaise: number } }> }>(
      `/api/groups/${token}/feed-all`,
      { method: "POST", body: JSON.stringify({}) },
    );
    if (res.feasible && res.solutions?.[0]) {
      setFeedAllMsg(`Found match: ${res.solutions[0].restaurantName} (${formatRupees(res.solutions[0].pricing.totalPaise)} total incl. fees).`);
    } else {
      setFeedAllMsg(res.blockingConstraint ?? "No single restaurant satisfies everyone.");
    }
  };

  if (!group) {
    return <div className="py-16 text-center text-sm text-[var(--chilli-text)]">{error ?? "Loading group…"}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">{group.title}</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {group.city} · Expires {new Date(group.expiresAt).toLocaleTimeString()} · Guest data auto-purges on expiry
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runFeedAll()}
          className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
        >
          Feed All of Us
        </button>
      </div>

      {feedAllMsg && <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">{feedAllMsg}</p>}
      {error && <p role="alert" className="rounded-xl bg-[var(--chilli-soft)] p-3 text-xs text-[var(--chilli-text)]">{error}</p>}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
          <h2 className="text-sm font-semibold text-[var(--text)]">Join as Guest (no account needed)</h2>
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Your name" value={guestName} onChange={(e) => setGuestName(e.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)]" />
            <select value={guestDiet} onChange={(e) => setGuestDiet(e.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)]">
              <option value="veg">veg</option>
              <option value="jain">jain</option>
              <option value="eggetarian">eggetarian</option>
              <option value="nonveg">nonveg</option>
            </select>
            <input placeholder="Allergens (peanut, dairy)" value={guestAllergens} onChange={(e) => setGuestAllergens(e.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)]" />
            <input placeholder="Spending cap (₹)" type="number" value={guestCap} onChange={(e) => setGuestCap(e.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)]" />
          </div>
          <button type="button" onClick={() => void join()} className="rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)] px-4 py-2 font-semibold text-[var(--text)] hover:border-[var(--accent)]">
            Join Group
          </button>

          <div className="border-t border-[var(--border)] pt-4">
            <h3 className="font-semibold text-[var(--text)]">Add Dish (checked against selected person)</h3>
            <div className="mt-2 flex gap-2">
              <select value={activePid} onChange={(e) => setActivePid(e.target.value)} className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-[var(--text)]">
                {group.participants.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.diet}{p.allergens.length ? `, no ${p.allergens.join("/")}` : ""})
                  </option>
                ))}
              </select>
              <input value={dishId} onChange={(e) => setDishId(e.target.value)} placeholder="D0001" className="w-24 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-[var(--text)]" />
              <button type="button" onClick={() => void addItem()} className="rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white">Add</button>
            </div>
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
          <h2 className="text-sm font-semibold text-[var(--text)]">Exact Split (incl. fees & GST)</h2>
          <ul className="divide-y divide-[var(--border)]">
            {group.split.shares.map((s) => (
              <li key={s.participantId} className="flex items-center justify-between py-2">
                <span className="text-[var(--text)]">
                  {s.name}
                  {s.exceedsCap && <span className="ml-2 text-amber-400">Over cap</span>}
                </span>
                <span className="font-semibold text-[var(--text)]">{formatRupees(s.totalSharePaise)}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between border-t border-[var(--border)] pt-2 text-sm font-bold text-[var(--text)]">
            <span>Group Total</span>
            <span>{formatRupees(group.split.pricing.totalPaise)}</span>
          </div>
          <p className="text-[10px] text-[var(--text-muted)]">{group.disclaimer}</p>
          {user && group.status === "open" && group.items.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  await apiFetch(`/api/groups/${token}/place`, { method: "POST", body: JSON.stringify({}) });
                  await load();
                } catch (err) {
                  setError(err instanceof ApiClientError ? err.message : "Host-only action.");
                }
              }}
              className="w-full rounded-xl bg-[var(--safe)] py-2.5 text-sm font-semibold text-[var(--text)]"
            >
              Host: Place Group Order
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
