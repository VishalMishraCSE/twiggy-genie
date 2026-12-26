"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthBackdrop } from "@/components/AuthBackdrop";
import { useAuth } from "@/components/AuthProvider";
import { IconEye } from "@/components/Icons";
import { ApiClientError, apiFetch } from "@/lib/api";
import { formatAllergen, formatDiet } from "@/lib/format";
import type { SafeUser } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const COMMON_ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export default function SignupPage() {
  const router = useRouter();
  const { setUser } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("12 MG Road, Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ user: SafeUser }>("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          city,
          address,
          diet,
          allergens,
          defaultBudgetRupees: budget.trim() ? Number(budget) : null,
        }),
      });
      setUser(res.user);
      router.push("/");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Signup failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthBackdrop>
      <div className="mx-auto w-full max-w-lg">
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)]/84 p-6 shadow-[var(--shadow-ticket)] backdrop-blur-xl">
        <h1 className="font-display text-2xl font-bold text-[var(--text)]">Create your Twiggy account</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Already registered?{" "}
          <Link href="/login" className="font-semibold text-[var(--plum-text)] hover:underline">
            Log in
          </Link>
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="name" className="block text-xs font-medium text-[var(--text-muted)]">
                Full name
              </label>
              <input
                id="name"
                name="name"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
              />
            </div>
            <div>
              <label htmlFor="city" className="block text-xs font-medium text-[var(--text-muted)]">
                City
              </label>
              <select
                id="city"
                name="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="signup-email" className="block text-xs font-medium text-[var(--text-muted)]">
              Email
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>

          <div>
            <label htmlFor="signup-password" className="block text-xs font-medium text-[var(--text-muted)]">
              Password (min 8 chars)
            </label>
            <div className="relative mt-1">
              <input
                id="signup-password"
                name="password"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] py-2 pr-10 pl-3 text-sm text-[var(--text)]"
              />
              <button
                type="button"
                aria-label={showPw ? "Hide password" : "Show password"}
                onClick={() => setShowPw((v) => !v)}
                className="absolute inset-y-0 right-2 flex items-center text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <IconEye className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="address" className="block text-xs font-medium text-[var(--text-muted)]">
              Delivery address
            </label>
            <input
              id="address"
              name="address"
              autoComplete="street-address"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="diet" className="block text-xs font-medium text-[var(--text-muted)]">
                Diet
              </label>
              <select
                id="diet"
                name="diet"
                value={diet}
                onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--text)]"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {formatDiet(d)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="budget" className="block text-xs font-medium text-[var(--text-muted)]">
                Default budget (₹, optional)
              </label>
              <input
                id="budget"
                name="budget"
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
              />
            </div>
          </div>

          <fieldset>
            <legend className="text-xs font-medium text-[var(--text-muted)]">
              Allergens to strictly block in code
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {COMMON_ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    aria-pressed={active}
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
          </fieldset>

          {error && (
            <p role="alert" className="rounded-xl border border-[var(--chilli)]/40 bg-[var(--chilli-soft)] p-2.5 text-xs text-[var(--chilli-text)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-plum w-full rounded-xl py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
          >
            {busy ? "Creating account…" : "Sign up"}
          </button>
        </form>
        </div>
      </div>
    </AuthBackdrop>
  );
}
