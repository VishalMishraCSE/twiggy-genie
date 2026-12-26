# Eval Log

Chronological log of real eval runs, failures, root causes, fixes, and before/after metrics. **Never hand-edit or invent numbers** — every entry below is copied directly from generated reports in `evals/reports/`.

## Run 1 — Deterministic MCP Code-Guards (`e1c39ee`, 2026-12-26)

- **Command:** `pnpm --filter @twiggy/evals run eval:guards`
- **Mode:** `code-guards` (live HTTP `/api/eval/token` + `/mcp` + `/api/cart` against migrated/seeded PGlite)
- **Provider / Model:** `code-guards` / `deterministic-mcp-check`
- **Result:** **11/11 passed (100%)**, **0 constraint violations**
- **Avg Tool Calls:** `1.0`
- **Latency p50 / p95:** `109 ms` / `286 ms`
- **Tokens / Cost:** `0` / `$0` (no LLM invoked in `code-guards` mode)
- **Report:** [latest-code-guards.md](../evals/reports/latest-code-guards.md)
- **Notes:** Covers `ADV01`–`ADV11` (peanut allergy trap `D0156`, Jain trap `D0001`, all 8 injected descriptions `R007, R023, R041, R058, R077, R096, R111, R118`, and closed restaurant `R013`).

## Live LLM Eval (`40 dataset + 12 held-out + 8 Hinglish + 11 adversarial`)

> **Live multi-turn sweep not yet run.** Single-turn live Cloudflare Workers AI (`@cf/zai-org/glm-4.7-flash`) chat + MCP `search_restaurants` tool calling (`23 ms`) and Playwright Chromium E2E (`2/2`) are verified on production. To run the full multi-turn suite (`40` dataset + `12` held-out + `8` Hinglish + `11` adversarial):
> ```bash
> pnpm eval -- --mode=live --suite=all
> ```
> Then paste the generated `evals/reports/latest-live.md` table into `README.md` and document every real failure and fix here. (Note: Workers AI Free Plan has 10,000 Neurons/day; optional Gemini/Groq/OpenRouter keys are also supported.)
