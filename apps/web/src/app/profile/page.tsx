"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { API_BASE_URL, ApiClientError, apiFetch } from "@/lib/api";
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
      setMsg("Profile saved. Guardrails now use your updated settings.");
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
        Please <Link href="/login" className="text-[var(--accent)] underline">log in</Link> to manage your profile and MCP tokens.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
      >
        <h1 className="text-lg font-bold text-white">Safety Profile</h1>
        <div>
          <label htmlFor="p-city" className="block text-xs text-neutral-300">City</label>
          <select
            id="p-city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[#0f1115] px-3 py-2 text-sm text-white"
          >
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="p-addr" className="block text-xs text-neutral-300">Delivery address</label>
          <input
            id="p-addr"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[#0f1115] px-3 py-2 text-sm text-white"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="p-diet" className="block text-xs text-neutral-300">Diet</label>
            <select
              id="p-diet"
              value={diet}
              onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[#0f1115] px-3 py-2 text-sm text-white"
            >
              {DIETS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="p-budget" className="block text-xs text-neutral-300">Default budget (₹)</label>
            <input
              id="p-budget"
              type="number"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[#0f1115] px-3 py-2 text-sm text-white"
            />
          </div>
        </div>
        <div>
          <p className="text-xs text-neutral-300">Allergens (blocked in code)</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {COMMON_ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() =>
                    setAllergens((prev) =>
                      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                    )
                  }
                  className={`rounded-full border px-3 py-1 text-xs ${
                    active
                      ? "border-red-500 bg-red-500/20 text-red-200"
                      : "border-[var(--border)] text-neutral-300"
                  }`}
                >
                  {active ? `✕ ${a}` : a}
                </button>
              );
            })}
          </div>
        </div>
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}
        <button
          type="submit"
          className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          Save Profile
        </button>
      </form>

      <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div>
          <h2 className="text-lg font-bold text-white">MCP Bearer Tokens</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Connect Cursor, Claude Desktop, or MCP Inspector to{" "}
            <code className="text-[var(--accent)]">{API_BASE_URL}/mcp</code>. Tokens are stored hashed and shown only once.
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            aria-label="Token label"
            value={tokenLabel}
            onChange={(e) => setTokenLabel(e.target.value)}
            placeholder="e.g. cursor-dev"
            className="flex-1 rounded-xl border border-[var(--border)] bg-[#0f1115] px-3 py-2 text-sm text-white"
          />
          <button
            type="button"
            onClick={() => void handleCreateToken()}
            className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
          >
            Generate Token
          </button>
        </div>

        {newToken && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <p className="font-semibold text-amber-200">Copy now — shown once:</p>
            <code className="mt-1 block break-all rounded bg-black/40 p-2 text-amber-100">
              {newToken}
            </code>
          </div>
        )}

        <ul className="divide-y divide-[var(--border)] text-xs">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between py-2.5">
              <div>
                <p className="font-medium text-white">{t.label}</p>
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
                  className="rounded-lg border border-red-500/40 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/10"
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
