"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ApiClientError, apiFetch, formatRupees } from "@/lib/api";

const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

interface DinerInput {
  label: string;
  diet: (typeof DIETS)[number];
  allergensText: string;
}

interface SolverCart {
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  rating: number;
  etaMinutes: number;
  assignments: Array<{
    dinerId: string;
    dinerLabel: string;
    dishId: string;
    dishName: string;
    vegType: string;
    jainFriendly: boolean;
    pricePaise: number;
  }>;
  pricing: {
    subtotalPaise: number;
    deliveryFeePaise: number;
    packagingFeePaise: number;
    taxPaise: number;
    totalPaise: number;
  };
  perPersonSplits: Array<{
    participantId: string;
    name: string;
    totalSharePaise: number;
  }>;
  disclaimer: string;
}

interface SolverResult {
  feasible: boolean;
  solutions: SolverCart[];
  blockingConstraint: string | null;
  solverLatencyMs: number;
}

export default function MealSolverPage() {
  const { user, loading } = useAuth();
  const [maxBudget, setMaxBudget] = useState("900");
  const [maxEta, setMaxEta] = useState("35");
  const [diners, setDiners] = useState<DinerInput[]>([
    { label: "Diner 1 (Veg)", diet: "veg", allergensText: "" },
    { label: "Diner 2 (Veg)", diet: "veg", allergensText: "" },
    { label: "Diner 3 (No dairy)", diet: "veg", allergensText: "dairy" },
    { label: "Diner 4 (Any)", diet: "nonveg", allergensText: "" },
  ]);
  const [result, setResult] = useState<SolverResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const solve = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<SolverResult>("/api/solver", {
        method: "POST",
        body: JSON.stringify({
          maxBudgetRupees: maxBudget.trim() ? Number(maxBudget) : null,
          maxEtaMinutes: maxEta.trim() ? Number(maxEta) : null,
          diners: diners.map((d) => ({
            label: d.label || "Guest",
            diet: d.diet,
            allergens: d.allergensText
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          })),
        }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Solver failed.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="text-[var(--accent)] underline">log in</Link> to run the Meal Solver.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h1 className="text-xl font-bold text-[var(--text)]">Deterministic Meal Solver</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Finds up to 3 complete single-restaurant carts in {user.city} where the{" "}
          <strong>final payable total</strong> (incl. delivery, packaging, and 5% GST) stays within budget
          and every diner passes <code className="text-[var(--accent)]">checkDish()</code>.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-sm">
          <div>
            <label htmlFor="s-budget" className="block text-[11px] text-[var(--text-muted)]">Max payable total (₹)</label>
            <input
              id="s-budget"
              type="number"
              value={maxBudget}
              onChange={(e) => setMaxBudget(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
          <div>
            <label htmlFor="s-eta" className="block text-[11px] text-[var(--text-muted)]">Max ETA (min)</label>
            <input
              id="s-eta"
              type="number"
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {diners.map((d, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 sm:grid-cols-[1fr_140px_1fr_auto]">
              <input
                type="text"
                aria-label={`Diner ${idx + 1} label`}
                value={d.label}
                onChange={(e) =>
                  setDiners((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)]"
              />
              <select
                aria-label={`Diner ${idx + 1} diet`}
                value={d.diet}
                onChange={(e) =>
                  setDiners((prev) =>
                    prev.map((x, i) =>
                      i === idx ? { ...x, diet: e.target.value as (typeof DIETS)[number] } : x,
                    ),
                  )
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs text-[var(--text)]"
              >
                {DIETS.map((dt) => <option key={dt} value={dt}>{dt}</option>)}
              </select>
              <input
                type="text"
                placeholder="Allergens (comma-sep, e.g. dairy, peanut)"
                value={d.allergensText}
                onChange={(e) =>
                  setDiners((prev) => prev.map((x, i) => (i === idx ? { ...x, allergensText: e.target.value } : x)))
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)]"
              />
              {diners.length > 1 && (
                <button
                  type="button"
                  onClick={() => setDiners((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-xs text-[var(--chilli-text)] hover:underline"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() =>
              setDiners((prev) => [...prev, { label: `Diner ${prev.length + 1}`, diet: "veg", allergensText: "" }])
            }
            className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium text-[var(--text)] hover:border-neutral-500"
          >
            + Add Diner
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void solve()}
            className="rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? "Solving…" : "Find Safe Carts"}
          </button>
        </div>

        {error && <p role="alert" className="mt-3 text-xs text-[var(--chilli-text)]">{error}</p>}
      </div>

      {result && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-muted)]">
            Solver completed in <strong className="text-[var(--text)]">{result.solverLatencyMs} ms</strong>
            {result.feasible ? ` · ${result.solutions.length} cart(s) found` : " · No feasible cart"}
          </p>

          {!result.feasible ? (
            <div className="rounded-2xl border border-amber-500/30 bg-[var(--turmeric-soft)] p-5 text-sm text-amber-200">
              {result.blockingConstraint}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {result.solutions.map((sol) => (
                <div
                  key={`${sol.restaurantId}-${sol.pricing.totalPaise}`}
                  className="flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--text)]">{sol.restaurantName}</h2>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {sol.cuisine} · ★ {sol.rating} · ETA ~{sol.etaMinutes} min
                      </p>
                    </div>
                    <span className="rounded-lg bg-emerald-500/15 px-2 py-1 font-bold text-[var(--leaf-text)]">
                      {formatRupees(sol.pricing.totalPaise)}
                    </span>
                  </div>

                  <ul className="mt-3 flex-1 divide-y divide-[var(--border)]">
                    {sol.assignments.map((a) => (
                      <li key={`${a.dinerId}-${a.dishId}`} className="flex justify-between gap-2 py-2">
                        <div>
                          <p className="font-medium text-[var(--text)]">{a.dishName}</p>
                          <p className="text-[10px] text-[var(--text-muted)]">
                            For {a.dinerLabel} · {a.vegType}{a.jainFriendly ? " / Jain" : ""}
                          </p>
                        </div>
                        <span className="text-[var(--text-muted)]">{formatRupees(a.pricePaise)}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-3 border-t border-[var(--border)] pt-2 text-[11px] text-[var(--text-muted)]">
                    <div className="flex justify-between"><span>Delivery + Pkg + GST</span><span>{formatRupees(sol.pricing.deliveryFeePaise + sol.pricing.packagingFeePaise + sol.pricing.taxPaise)}</span></div>
                    <p className="mt-2 text-[10px] text-[var(--text-muted)]">{sol.disclaimer}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
