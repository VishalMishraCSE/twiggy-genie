"use client";

import { useState } from "react";
import type { ToolTraceEntry } from "@/lib/types";

const STEP_LABELS: Record<string, string> = {
  search_restaurants: "Searched open restaurants",
  get_menu: "Checked menu & safety rules",
  add_to_cart: "Added item to ticket",
  update_cart_item: "Updated ticket quantity",
  view_cart: "Reviewed current ticket",
  preview_order: "Prepared bill preview",
  place_order: "Placed order",
  track_order: "Checked order status",
  cancel_order: "Cancelled order",
  get_profile: "Loaded diet & allergen profile",
};

export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!trace || trace.length === 0) return null;

  const totalMs = trace.reduce((s, t) => s + t.durationMs, 0);

  return (
    <div className="mt-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)]/90 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[var(--text-muted)] transition hover:text-[var(--text)]"
      >
        <span className="flex items-center gap-2 font-medium">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--plum-text)]" aria-hidden="true" />
          <span>{expanded ? "Hide steps" : "Show steps"}</span>
          <span className="tabular-nums opacity-75">
            ({trace.length} · {totalMs} ms)
          </span>
        </span>
        <span aria-hidden="true" className="text-[11px]">{expanded ? "▲" : "▼"}</span>
      </button>

      {expanded && (
        <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {trace.map((step, idx) => (
            <li key={`${step.tool}-${idx}`} className="px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-[var(--text)]">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      step.ok
                        ? "bg-[var(--leaf-soft)] text-[var(--leaf-text)]"
                        : "bg-[var(--chilli-soft)] text-[var(--chilli-text)]"
                    }`}
                  >
                    {step.ok ? "✓ OK" : "✕ Blocked"}
                  </span>
                  <span>{STEP_LABELS[step.tool] ?? step.tool}</span>
                </span>
                <span className="tabular-nums text-[10px] text-[var(--text-muted)]">
                  {step.durationMs} ms
                </span>
              </div>
              {!step.ok && (
                <p className="mt-1 text-[11px] text-[var(--chilli-text)]">{step.summary}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
