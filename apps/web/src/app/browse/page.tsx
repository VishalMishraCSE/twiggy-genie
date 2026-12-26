"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { DietBadge } from "@/components/ChatCards";
import { IconCart, IconChilli, IconClock, IconInfo } from "@/components/Icons";
import { ApiClientError, apiFetch, formatRupees } from "@/lib/api";
import { getCuisineImage, getDishImage } from "@/lib/dish-images";
import { formatAllergen } from "@/lib/format";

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

function humanizeReason(text: string): string {
  return text.replace(
    /\b(tree_nut|peanut|dairy|gluten|soy|egg|shellfish|sesame|mustard|fish)\b/gi,
    (m) => formatAllergen(m.toLowerCase()),
  );
}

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
  const [menuCuisine, setMenuCuisine] = useState("");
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

  const openMenu = async (id: string, name: string, restCuisine: string) => {
    setSelectedId(id);
    setMenuName(name);
    setMenuCuisine(restCuisine);
    setStatusMsg(null);
    const res = await apiFetch<{ dishes: MenuDish[] }>(
      `/api/restaurants/${id}/menu`,
    );
    setDishes(res.dishes);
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
    <div className="space-y-5">
      <div className="hero-wave-bg flex flex-wrap items-end gap-3 rounded-2xl border border-[var(--border-strong)] p-4 shadow-[var(--shadow-card)]">
        <div>
          <label htmlFor="b-city" className="block text-[11px] font-medium text-[var(--text-muted)]">City</label>
          <select
            id="b-city"
            name="city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-xs text-[var(--text)]"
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
            className="mt-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-xs text-[var(--text)]"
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
            className="mt-1 w-28 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-xs tabular-nums text-[var(--text)]"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-xs font-medium text-[var(--text)]">
          <input
            id="b-veg"
            name="vegOnly"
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
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--leaf)]/45 bg-[var(--leaf-soft)] px-4 py-2.5 text-xs font-medium text-[var(--leaf-text)]"
        >
          <span>{statusMsg}</span>
          <Link href="/" className="font-semibold underline">Open Ticket</Link>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1.15fr]">
        <div className="space-y-2.5">
          {restaurants.length === 0 ? (
            <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--text-muted)]">
              No open restaurants match those filters for your safety profile.
            </p>
          ) : (
            restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void openMenu(r.id, r.name, r.cuisine)}
                className={`flex w-full items-center gap-3.5 rounded-2xl border p-3.5 text-left transition ${
                  selectedId === r.id
                    ? "border-[var(--plum-text)] bg-[var(--plum-soft)] shadow-[var(--shadow-glow)]"
                    : "border-[var(--border-strong)] bg-[var(--surface-card)] hover:border-[var(--plum-text)]/70"
                }`}
              >
                <img
                  src={getCuisineImage(r.cuisine)}
                  alt={r.name}
                  width={54}
                  height={54}
                  loading="lazy"
                  className="h-[54px] w-[54px] shrink-0 rounded-xl border border-[var(--border-strong)] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-sm font-bold text-[var(--text)]">{r.name}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {r.cuisine} · {r.openHours} IST · <span className="whitespace-nowrap">★ {r.rating}</span>
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums text-xs whitespace-nowrap">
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
          className="scroll-mt-24 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]"
        >
          <h2 className="font-display text-lg font-bold text-[var(--text)]">
            {selectedId ? menuName : "Select a restaurant to view menu"}
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Uses the restaurant&apos;s listed ingredients; cross-contamination can&apos;t be ruled out.
          </p>

          <ul className="mt-3 divide-y divide-[var(--border)] lg:max-h-[68vh] lg:overflow-y-auto">
            {dishes.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-3 sm:flex-nowrap">
                <img
                  src={getDishImage(d.name, menuCuisine)}
                  alt={d.name}
                  width={56}
                  height={56}
                  loading="lazy"
                  className="h-14 w-14 shrink-0 rounded-xl border border-[var(--border-strong)] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <DietBadge vegType={d.vegType} jainFriendly={d.jainFriendly} />
                    <span className="tabular-nums text-sm font-bold text-[var(--text)]">
                      {formatRupees(d.pricePaise)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm font-semibold text-[var(--text)]">{d.name}</p>
                  <p className="flex items-center gap-2 tabular-nums text-[11px] text-[var(--text-muted)]">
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
                  {!d.safety.allowed && (
                    <p className="mt-1 text-[11px] font-medium text-[var(--chilli-text)]">
                      Blocked: {humanizeReason(d.safety.blockingReasons.join(" "))}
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
                      setWhyNot({
                        ...res,
                        checks: res.checks.map((c) => ({ ...c, message: humanizeReason(c.message) })),
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--plum-text)]"
                  >
                    <IconInfo className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    Why?
                  </button>
                  <button
                    type="button"
                    disabled={!d.safety.allowed}
                    onClick={() => void addDish(d.id, d.name)}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      d.safety.allowed
                        ? "btn-plum text-white"
                        : "cursor-not-allowed border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)]"
                    }`}
                  >
                    {d.safety.allowed && <IconCart className="h-3.5 w-3.5" />}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 text-xs shadow-[var(--shadow-ticket)]">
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
                <li key={c.rule} className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-card)] p-2.5">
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
