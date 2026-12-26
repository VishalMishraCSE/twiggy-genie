"use client";

import { useState } from "react";
import type { ToolTraceEntry } from "@/lib/types";

export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!trace || trace.length === 0) return null;

  return (
    <div className="mt-2 rounded-lg border border-[var(--border)] bg-[#12151c] text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[var(--text-muted)] hover:text-white"
      >
        <span className="flex items-center gap-2 font-mono">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
          {trace.length} MCP tool call{trace.length === 1 ? "" : "s"}
          <span className="text-[11px] opacity-75">
            ({trace.reduce((s, t) => s + t.durationMs, 0)} ms)
          </span>
        </span>
        <span className="text-[11px]">{expanded ? "Hide trace ▲" : "Show trace ▼"}</span>
      </button>

      {expanded && (
        <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {trace.map((step, idx) => (
            <li key={`${step.tool}-${idx}`} className="px-3 py-2 font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                      step.ok
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-red-500/15 text-red-400"
                    }`}
                  >
                    {step.ok ? "ok" : step.errorCode ?? "err"}
                  </span>
                  {step.tool}
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  {step.durationMs}ms{step.attempts > 1 ? ` · ${step.attempts} tries` : ""}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-neutral-300">{step.summary}</p>
              <pre className="mt-1 max-h-24 overflow-x-auto rounded bg-black/40 p-1.5 text-[10px] text-neutral-400">
                {JSON.stringify(step.args)}
              </pre>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
