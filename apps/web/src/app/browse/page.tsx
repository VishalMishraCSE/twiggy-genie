"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ApiClientError, apiFetch, formatRupees } from "@/lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const CUISINES = [
  "",
  "South Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "North Indian",
  "Seafood",
];

interface RestaurantCard {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  openHours: string;
  isOpenNow: boolean;
  estimatedEtaMinutes: number;
  safeDishCount: number;
  minSafePricePaise: number;
}

interface MenuDish {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  etaMinutes: number;
  rating: number;
  safety: {
    allowed: boolean;
    code: string | null;
    blockingReasons: string[];
    disclaimer: string;
  };
}

export default function BrowsePage() {
  const { user, loading } = useAuth();
  const [city, setCity] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuName, setMenuName] = useState("");
  const [dishes, setDishes] = useState<MenuDish[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [whyNot, setWhyNot] = useState<{
    dishName: string;
    blockingCode: string | null;
    checks: Array<{ rule: string; passed: boolean; message: string }>;
    disclaimer: string;
  } | null>(null);

  useEffect(() => {
    if (user && !city) setCity(user.city);
  }, [user, city]);

  const loadRestaurants = useCallback(async () => {
    if (!user) return;
    const params = new URLSearchParams();
    if (city) params.set("city", city);
    if (cuisine) params.set("cuisine", cuisine);
    if (maxPrice) params.set("maxPriceRupees", maxPrice);
    if (vegOnly) params.set("vegOnly", "true");
    params.set("pageSize", "24");
    const res = await apiFetch<{ restaurants: RestaurantCard[] }>(
      `/api/restaurants?${params.toString()}`,
    );
    setRestaurants(res.restaurants);
  }, [user, city, cuisine, maxPrice, vegOnly]);

  useEffect(() => {
    void loadRestaurants();
  }, [loadRestaurants]);

  const openMenu = async (id: string, name: string) => {
    setSelectedId(id);
    setMenuName(name);
    setStatusMsg(null);
    const res = await apiFetch<{ dishes: MenuDish[] }>(
      `/api/restaurants/${id}/menu`,
    );
    setDishes(res.dishes);
  };

  const addDish = async (dishId: string, replaceCart = false) => {
    setStatusMsg(null);
    try {
      await apiFetch("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dishId, quantity: 1, replaceCart }),
      });
      setStatusMsg(`Added ${dishId} to your cart. Open Genie Chat to preview & confirm.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "CART_RESTAURANT_CONFLICT") {
        if (window.confirm(`${err.message}\n\nReplace your existing cart with this restaurant?`)) {
          await addDish(dishId, true);
        }
        return;
      }
      setStatusMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to add dish.",
      );
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="text-[var(--accent)] underline">log in</Link> to browse menus personalized for your diet & allergens.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div>
          <label htmlFor="b-city" className="block text-[11px] text-[var(--text-muted)]">City</label>
          <select
            id="b-city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 rounded-lg border border-[var(--border)] bg-[#0f1115] px-3 py-1.5 text-xs text-white"
          >
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="b-cuisine" className="block text-[11px] text-[var(--text-muted)]">Cuisine</label>
          <select
            id="b-cuisine"
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="mt-1 rounded-lg border border-[var(--border)] bg-[#0f1115] px-3 py-1.5 text-xs text-white"
          >
            {CUISINES.map((c) => <option key={c || "all"} value={c}>{c || "All cuisines"}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="b-price" className="block text-[11px] text-[var(--text-muted)]">Max ₹/dish</label>
          <input
            id="b-price"
            type="number"
            placeholder="e.g. 300"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="mt-1 w-24 rounded-lg border border-[var(--border)] bg-[#0f1115] px-3 py-1.5 text-xs text-white"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-xs text-neutral-300">
          <input
            type="checkbox"
            checked={vegOnly}
            onChange={(e) => setVegOnly(e.target.checked)}
          />
          Veg only
        </label>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-2 text-xs text-white">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-2.5">
          {restaurants.length === 0 ? (
            <p className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--text-muted)]">
              No open restaurants match those filters for your safety profile.
            </p>
          ) : (
            restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void openMenu(r.id, r.name)}
                className={`flex w-full items-center justify-between rounded-xl border p-4 text-left transition ${
                  selectedId === r.id
                    ? "border-[var(--accent)] bg-[var(--surface-elevated)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-neutral-500"
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-white">{r.name}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {r.cuisine} · {r.openHours} IST · ★ {r.rating}
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-medium text-white">~{r.estimatedEtaMinutes} min</p>
                  <p className="text-[11px] text-[var(--safe)]">
                    {r.safeDishCount} safe · from {formatRupees(r.minSafePricePaise)}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="text-sm font-semibold text-white">
            {selectedId ? `${menuName} (${selectedId})` : "Select a restaurant to view menu"}
          </h2>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Based on the restaurant&apos;s listed ingredients; cross-contamination cannot be ruled out.
          </p>

          <ul className="mt-3 max-h-[60vh] divide-y divide-[var(--border)] overflow-y-auto">
            {dishes.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">{d.name}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {formatRupees(d.pricePaise)} · {d.vegType}
                    {d.jainFriendly ? " · Jain" : ""} · Spice {d.spiceLevel}/5 · ~{d.etaMinutes} min
                  </p>
                  {!d.safety.allowed && (
                    <p className="mt-0.5 text-[11px] text-red-400">
                      Blocked ({d.safety.code}): {d.safety.blockingReasons.join(" ")}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await apiFetch<{
                        dishName: string;
                        blockingCode: string | null;
                        checks: Array<{ rule: string; passed: boolean; message: string }>;
                        disclaimer: string;
                      }>(`/api/dishes/${d.id}/why-not`);
                      setWhyNot(res);
                    }}
                    className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] text-neutral-300 hover:border-neutral-500"
                  >
                    Why?
                  </button>
                  <button
                    type="button"
                    disabled={!d.safety.allowed}
                    onClick={() => void addDish(d.id)}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500"
                  >
                    {d.safety.allowed ? "Add" : "Blocked"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {whyNot && (
        <div
          role="dialog"
          aria-label="Safety receipt details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
            <div className="flex items-start justify-between">
              <h3 className="text-sm font-bold text-white">Safety Receipt: {whyNot.dishName}</h3>
              <button type="button" onClick={() => setWhyNot(null)} className="text-neutral-400 hover:text-white">✕</button>
            </div>
            <ul className="mt-3 space-y-2">
              {whyNot.checks.map((c) => (
                <li key={c.rule} className="flex items-start gap-2 rounded-lg bg-[#0f1115] p-2">
                  <span className={c.passed ? "text-emerald-400" : "text-red-400"}>
                    {c.passed ? "✓" : "✕"}
                  </span>
                  <span>
                    <strong className="uppercase text-neutral-300">{c.rule}:</strong>{" "}
                    <span className="text-neutral-200">{c.message}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[10px] text-neutral-500">{whyNot.disclaimer}</p>
          </div>
        </div>
      )}
    </div>
  );
}
