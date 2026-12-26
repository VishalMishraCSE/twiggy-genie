"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { IconShieldCheck, IconUser } from "@/components/Icons";
import { API_BASE_URL, ApiClientError, apiFetch } from "@/lib/api";
import { formatAllergen, formatDiet } from "@/lib/format";
import type { SafeUser } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const COMMON_ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

interface TokenRow {
  id: string;
  label: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export default function ProfilePage() {
  const { user, loading, setUser } = useAuth();
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [tokenLabel, setTokenLabel] = useState("cursor-desktop");
  const [newToken, setNewToken] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setAddress(user.address);
    setCity(user.city);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(user.defaultBudgetRupees !== null ? String(user.defaultBudgetRupees) : "");
  }, [user]);

  const loadTokens = useCallback(async () => {
    if (!user) return;
    const res = await apiFetch<{ tokens: TokenRow[] }>("/api/tokens");
    setTokens(res.tokens);
  }, [user]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ user: SafeUser }>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          address,
          city,
          diet,
          allergens,
          defaultBudgetRupees: budget.trim() ? Number(budget) : null,
        }),
      });
      setUser(res.user);
      setMsg("Profile saved. Diet and allergen checks now use your updated settings.");
    } catch (err) {
      setMsg(err instanceof ApiClientError ? err.message : "Failed to save.");
    }
  };

  const handleCreateToken = async () => {
    setNewToken(null);
    const created = await apiFetch<{ token: string }>("/api/tokens", {
      method: "POST",
      body: JSON.stringify({ label: tokenLabel || "mcp-client", expiresInDays: 30 }),
    });
    setNewToken(created.token);
    await loadTokens();
  };

  const handleRevoke = async (id: string) => {
    await apiFetch(`/api/tokens/${id}`, { method: "DELETE" });
    await loadTokens();
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="font-semibold text-[var(--plum-text)] underline">log in</Link> to manage your profile and MCP tokens.
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-2">
      <form
        onSubmit={saveProfile}
        className="hero-wave-bg space-y-4 rounded-2xl border border-[var(--border-strong)] p-6 shadow-[var(--shadow-card)]"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--plum-text)]/35 bg-[var(--plum-soft)] text-[var(--plum-text)]">
            <IconUser className="h-5 w-5" />
          </span>
          <h1 className="font-display text-xl font-bold text-[var(--text)]">Diet &amp; Allergen Profile</h1>
        </div>
        <div>
          <label htmlFor="p-city" className="block text-xs font-medium text-[var(--text-muted)]">City</label>
          <select
            id="p-city"
            name="city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
          >
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="p-addr" className="block text-xs font-medium text-[var(--text-muted)]">Delivery address</label>
          <input
            id="p-addr"
            name="address"
            autoComplete="street-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="p-diet" className="block text-xs font-medium text-[var(--text-muted)]">Diet</label>
            <select
              id="p-diet"
              name="diet"
              value={diet}
              onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
            >
              {DIETS.map((d) => <option key={d} value={d}>{formatDiet(d)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="p-budget" className="block text-xs font-medium text-[var(--text-muted)]">Default budget (₹)</label>
            <input
              id="p-budget"
              name="budget"
              type="number"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
            />
          </div>
        </div>
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Allergens (blocked in code)</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {COMMON_ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setAllergens((prev) =>
                      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                    )
                  }
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "border-[var(--chilli)] bg-[var(--chilli-soft)] text-[var(--chilli-text)] shadow-[0_0_16px_-4px_rgba(200,50,30,0.6)]"
                      : "border-[var(--border-strong)] bg-[var(--surface-input)] text-[var(--text)] hover:border-[var(--plum-text)]"
                  }`}
                >
                  {active ? `✕ ${formatAllergen(a)}` : formatAllergen(a)}
                </button>
              );
            })}
          </div>
        </div>
        {msg && <p role="status" className="text-xs font-medium text-[var(--leaf-text)]">{msg}</p>}
        <button
          type="submit"
          className="btn-plum inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition"
        >
          <IconShieldCheck className="h-4 w-4" />
          <span>Save Profile</span>
        </button>
      </form>

      <section className="space-y-4 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-6 shadow-[var(--shadow-card)]">
        <div>
          <h2 className="font-display text-xl font-bold text-[var(--text)]">MCP Bearer Tokens</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Connect Cursor, Claude Desktop, or MCP Inspector to{" "}
            <code className="text-[var(--plum-text)]">{API_BASE_URL}/mcp</code>. Tokens are stored hashed and shown only once.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <div className="flex-1">
            <label htmlFor="token-label" className="sr-only">Token label</label>
            <input
              id="token-label"
              name="tokenLabel"
              type="text"
              value={tokenLabel}
              onChange={(e) => setTokenLabel(e.target.value)}
              placeholder="e.g. cursor-desktop"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCreateToken()}
            className="btn-plum shrink-0 rounded-xl px-4 py-2 text-xs font-semibold text-white"
          >
            Generate Token
          </button>
        </div>

        {newToken && (
          <div className="rounded-xl border border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] p-3 text-xs text-[var(--turmeric-text)]">
            <p className="font-semibold">Copy now — shown once:</p>
            <code className="mt-1 block break-all rounded bg-[var(--surface)] p-2 text-[var(--text)]">
              {newToken}
            </code>
          </div>
        )}

        <ul className="divide-y divide-[var(--border)] text-xs">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between py-2.5">
              <div>
                <p className="font-semibold text-[var(--text)]">{t.label}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {t.revokedAt
                    ? "Revoked"
                    : `Expires ${new Date(t.expiresAt).toLocaleDateString()}`}
                </p>
              </div>
              {!t.revokedAt && (
                <button
                  type="button"
                  onClick={() => void handleRevoke(t.id)}
                  className="rounded-lg border border-[var(--chilli)]/50 px-2.5 py-1 text-[11px] font-medium text-[var(--chilli-text)] hover:bg-[var(--chilli-soft)]"
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
