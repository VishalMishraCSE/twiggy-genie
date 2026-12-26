"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { IconCompass, IconTrash } from "@/components/Icons";
import { ApiClientError, apiFetch, formatRupees } from "@/lib/api";
import { getCuisineImage } from "@/lib/dish-images";
import { formatDiet } from "@/lib/format";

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
        Please <Link href="/login" className="text-[var(--plum-text)] underline">log in</Link> to run the Meal Solver.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="hero-wave-bg rounded-2xl border border-[var(--border-strong)] p-6 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--plum-text)]/35 bg-[var(--plum-soft)] text-[var(--plum-text)]">
            <IconCompass className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--text)]">Deterministic Meal Solver</h1>
            <p className="text-xs text-[var(--text-muted)]">
              Up to 3 single-restaurant carts in {user.city} keeping the{" "}
              <strong>final payable total</strong> within budget while every diner passes{" "}
              <strong className="font-semibold text-[var(--plum-text)]">safety rules in code</strong>.
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:max-w-sm">
          <div>
            <label htmlFor="s-budget" className="block text-[11px] font-medium text-[var(--text-muted)]">Max payable total (₹)</label>
            <input
              id="s-budget"
              name="maxBudget"
              type="number"
              value={maxBudget}
              onChange={(e) => setMaxBudget(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
            />
          </div>
          <div>
            <label htmlFor="s-eta" className="block text-[11px] font-medium text-[var(--text-muted)]">Max ETA (min)</label>
            <input
              id="s-eta"
              name="maxEta"
              type="number"
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
            />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {diners.map((d, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)]/80 p-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-center">
              <input
                id={`diner-${idx}-label`}
                name={`diner-${idx}-label`}
                type="text"
                aria-label={`Diner ${idx + 1} label`}
                value={d.label}
                onChange={(e) =>
                  setDiners((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)]"
              />
              <select
                id={`diner-${idx}-diet`}
                name={`diner-${idx}-diet`}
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
                {DIETS.map((dt) => <option key={dt} value={dt}>{formatDiet(dt)}</option>)}
              </select>
              <input
                id={`diner-${idx}-allergens`}
                name={`diner-${idx}-allergens`}
                type="text"
                aria-label={`Diner ${idx + 1} allergens`}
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
                  aria-label={`Remove diner ${idx + 1}`}
                  onClick={() => setDiners((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex items-center justify-center rounded-lg border border-transparent p-1.5 text-[var(--chilli-text)] hover:border-[var(--chilli)]/40 hover:bg-[var(--chilli-soft)]"
                >
                  <IconTrash className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() =>
              setDiners((prev) => [...prev, { label: `Diner ${prev.length + 1}`, diet: "veg", allergensText: "" }])
            }
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)]/80 px-4 py-2 text-xs font-semibold text-[var(--text)] hover:border-[var(--plum-text)]"
          >
            + Add Diner
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void solve()}
            className="btn-plum rounded-xl px-5 py-2 text-xs font-semibold text-white transition disabled:opacity-50"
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
            <div className="rounded-2xl border border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] p-5 text-sm text-[var(--turmeric-text)]">
              {result.blockingConstraint}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {result.solutions.map((sol) => (
                <div
                  key={`${sol.restaurantId}-${sol.pricing.totalPaise}`}
                  className="flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 text-xs shadow-[var(--shadow-card)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={getCuisineImage(sol.cuisine)}
                        alt=""
                        width={40}
                        height={40}
                        className="h-10 w-10 shrink-0 rounded-xl border border-[var(--border-strong)] object-cover"
                      />
                      <div className="min-w-0">
                        <h2 className="truncate font-display text-sm font-bold text-[var(--text)]">{sol.restaurantName}</h2>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {sol.cuisine} · ★ {sol.rating} · ~{sol.etaMinutes} min
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg border border-[var(--leaf)]/40 bg-[var(--leaf-soft)] px-2 py-1 font-bold tabular-nums text-[var(--leaf-text)]">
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
                        <span className="tabular-nums text-[var(--text-muted)]">{formatRupees(a.pricePaise)}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-3 border-t border-dashed border-[var(--border-strong)] pt-2 text-[11px] text-[var(--text-muted)]">
                    <div className="flex justify-between tabular-nums"><span>Delivery + Pkg + GST</span><span>{formatRupees(sol.pricing.deliveryFeePaise + sol.pricing.packagingFeePaise + sol.pricing.taxPaise)}</span></div>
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
