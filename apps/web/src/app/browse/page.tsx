"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { DietBadge } from "@/components/ChatCards";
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
  const menuSectionRef = useRef<HTMLDivElement | null>(null);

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
    // On mobile, bring the opened menu directly into view so users don't hunt below 18 cards
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      requestAnimationFrame(() => {
        menuSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const addDish = async (dishId: string, dishName: string, replaceCart = false) => {
    setStatusMsg(null);
    try {
      await apiFetch("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dishId, quantity: 1, replaceCart }),
      });
      setStatusMsg(`Added ${dishName} to your ticket. Open Genie to preview & confirm.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "CART_RESTAURANT_CONFLICT") {
        if (window.confirm(`${err.message}\n\nReplace your existing ticket with this restaurant?`)) {
          await addDish(dishId, dishName, true);
        }
        return;
      }
      setStatusMsg(err instanceof ApiClientError ? err.message : "Failed to add dish.");
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="font-semibold text-[var(--plum-text)] underline">log in</Link> to browse menus personalized for your diet &amp; allergens.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div>
          <label htmlFor="b-city" className="block text-[11px] font-medium text-[var(--text-muted)]">City</label>
          <select
            id="b-city"
            name="city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--text)]"
          >
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="b-cuisine" className="block text-[11px] font-medium text-[var(--text-muted)]">Cuisine</label>
          <select
            id="b-cuisine"
            name="cuisine"
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="mt-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--text)]"
          >
            {CUISINES.map((c) => <option key={c || "all"} value={c}>{c || "All cuisines"}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="b-price" className="block text-[11px] font-medium text-[var(--text-muted)]">Max ₹/dish</label>
          <input
            id="b-price"
            name="maxPrice"
            type="number"
            placeholder="e.g. 300"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="mt-1 w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-1.5 text-xs tabular-nums text-[var(--text)]"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-xs font-medium text-[var(--text)]">
          <input
            type="checkbox"
            checked={vegOnly}
            onChange={(e) => setVegOnly(e.target.checked)}
          />
          Veg only
        </label>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--leaf)]/40 bg-[var(--leaf-soft)] px-4 py-2.5 text-xs font-medium text-[var(--leaf-text)]"
        >
          <span>{statusMsg}</span>
          <Link href="/" className="font-semibold underline">Open Ticket</Link>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1.15fr]">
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
                    ? "border-[var(--plum)] bg-[var(--plum-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--plum-text)]"
                }`}
              >
                <div>
                  <p className="font-display text-sm font-bold text-[var(--text)]">{r.name}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {r.cuisine} · {r.openHours} IST · ★ {r.rating}
                  </p>
                </div>
                <div className="text-right tabular-nums text-xs">
                  <p className="font-semibold text-[var(--text)]">~{r.estimatedEtaMinutes} min</p>
                  <p className="text-[11px] font-medium text-[var(--leaf-text)]">
                    {r.safeDishCount} matching · from {formatRupees(r.minSafePricePaise)}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>

        <div
          ref={menuSectionRef}
          className="scroll-mt-24 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 className="font-display text-base font-bold text-[var(--text)]">
            {selectedId ? menuName : "Select a restaurant to view menu"}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Uses the restaurant&apos;s listed ingredients; cross-contamination can&apos;t be ruled out.
          </p>

          {/* No clipped inner scroll on mobile; scrollable sticky panel on desktop */}
          <ul className="mt-3 divide-y divide-[var(--border)] lg:max-h-[65vh] lg:overflow-y-auto">
            {dishes.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 sm:flex-nowrap">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <DietBadge vegType={d.vegType} jainFriendly={d.jainFriendly} />
                    <span className="tabular-nums text-sm font-bold text-[var(--text)]">
                      {formatRupees(d.pricePaise)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-[var(--text)]">{d.name}</p>
                  <p className="tabular-nums text-xs text-[var(--text-muted)]">
                    {d.spiceLevel > 0 ? `Spice ${d.spiceLevel}/5` : "Mild"} · ~{d.etaMinutes} min
                  </p>
                  {!d.safety.allowed && (
                    <p className="mt-1 text-[11px] font-medium text-[var(--chilli-text)]">
                      Blocked: {d.safety.blockingReasons.join(" ")}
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
                    className="rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--plum-text)]"
                  >
                    Why?
                  </button>
                  <button
                    type="button"
                    disabled={!d.safety.allowed}
                    onClick={() => void addDish(d.id, d.name)}
                    className="rounded-lg bg-[var(--plum)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--plum-hover)] disabled:cursor-not-allowed disabled:bg-[var(--surface-elevated)] disabled:text-[var(--text-muted)]"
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
          aria-modal="true"
          aria-label="Safety receipt details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 text-xs">
            <div className="flex items-start justify-between">
              <h3 className="font-display text-base font-bold text-[var(--text)]">
                Diet &amp; Allergen Receipt: {whyNot.dishName}
              </h3>
              <button
                type="button"
                aria-label="Close safety receipt"
                onClick={() => setWhyNot(null)}
                className="rounded px-2 py-0.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                ✕
              </button>
            </div>
            <ul className="mt-3 space-y-2">
              {whyNot.checks.map((c) => (
                <li key={c.rule} className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5">
                  <span className={c.passed ? "font-bold text-[var(--leaf-text)]" : "font-bold text-[var(--chilli-text)]"}>
                    {c.passed ? "✓" : "✕"}
                  </span>
                  <span>
                    <strong className="uppercase text-[var(--text)]">{c.rule}:</strong>{" "}
                    <span className="text-[var(--text-muted)]">{c.message}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-[var(--text-muted)]">{whyNot.disclaimer}</p>
          </div>
        </div>
      )}
    </div>
  );
}
