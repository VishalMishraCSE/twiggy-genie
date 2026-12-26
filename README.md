# Twiggy Genie

AI-powered food ordering platform with a Commerce API, stateless Streamable HTTP MCP server (`/mcp`), and Genie — a guardrail-enforced ordering agent that operates exclusively over `/mcp`.

> Status: **Phase 1 in progress** (Foundation, `packages/core` guardrails, Drizzle schema & seed). Live URLs, MCP client configs, and eval tables will be populated as phases complete.

## Repository Layout

- `packages/core` — Domain logic, guardrails, pricing, ETA, IST hours, order FSM, confirmation crypto, sanitization.
- `apps/server` — Fastify REST API, `/api/eval/token`, `/mcp`, SSE, simulator, Genie agent *(Phase 2–3)*.
- `apps/web` — Next.js + Tailwind web app *(Phase 3, 5)*.
- `evals` — End-to-end eval harness *(Phase 4)*.
- `twiggy_genie_v1` — Original dataset (120 restaurants, 3,000 dishes, 40 intents).
- `docs/` — [BRIEF.md](docs/BRIEF.md), [ARCHITECTURE.md](docs/ARCHITECTURE.md), [SUBMISSION.md](docs/SUBMISSION.md), [EVAL_LOG.md](docs/EVAL_LOG.md).

## Quick Setup (Phase 1)

```bash
corepack enable
pnpm install
cp .env.example .env
# Optional local DB via Docker:
docker compose up -d db
# Push schema & seed dataset (idempotent):
pnpm db:migrate
pnpm db:seed
# Run tests & checks:
pnpm typecheck
pnpm test
```

## Demo Accounts (Seeded, Dummy Data Only)

Safe to publish. Used only against the seeded sample catalogue.

| Diet | Email | Password | City | Allergens | Budget |
| --- | --- | --- | --- | --- | --- |
| `veg` | `demo.veg@twiggy.local` | `TwiggyDemo123!` | Bengaluru | `peanut` | ₹500 |
| `jain` | `demo.jain@twiggy.local` | `TwiggyDemo123!` | Mumbai | `gluten` | ₹450 |
| `eggetarian` | `demo.egg@twiggy.local` | `TwiggyDemo123!` | Delhi | `shellfish` | ₹600 |
| `nonveg` | `demo.nonveg@twiggy.local` | `TwiggyDemo123!` | Hyderabad | `dairy` | ₹700 |

## Automated Eval Token (`POST /api/eval/token`)

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token":"..."}` usable as `Authorization: Bearer <token>` against `/mcp`. *(Endpoint wired in Phase 2.)*

## Feature Status

| ID | Feature | Status | How to Try |
| --- | --- | --- | --- |
| M1 | Auth, profile, MCP tokens, `/api/eval/token` | not built (Phase 2) | — |
| M2 | Commerce API, ETA, IST hours, simulator | not built (Phase 2) | Core math in `packages/core` |
| M3 | MCP server (`/mcp`, 10 tools, confirmations) | not built (Phase 2) | — |
| M4 | Genie agent (MCP-client-only, FSM gate) | not built (Phase 3) | — |
| M5 | Guardrails in code (`checkDish`, fail-closed) | partial (core complete in Phase 1) | `pnpm --filter @twiggy/core test` |
| M6 | Evals (`pnpm eval`, 40 intents + held-out) | not built (Phase 4) | — |
| G1 | Streaming + tool-call trace + live cart | not built (Phase 3) | — |
| G2 | Preference memory | not built (Phase 5) | — |
| G3 | Live order tracking (SSE + reconnect) | not built (Phase 5) | — |
| S1 | Safe Group Order | not built (Phase 5) | — |
| S2 | Meal Solver | not built (Phase 5) | — |
| S3 | Safety Receipt | not built (Phase 5) | — |
| S4 | Late Order Rescue | not built (Phase 5) | — |
| Bonus | Hinglish, Voice, Time/Weather suggestions | not built (Phase 5) | — |

## AI Usage Log

Updated every phase. *The "What I reviewed or changed" column is intentionally left blank for the project owner to fill in.*

| Phase | Tool Used | What It Generated | What I Reviewed or Changed |
| --- | --- | --- | --- |
| Phase 0 | Antigravity (Gemini) | Dataset audit (`twiggy_genie_v1`), prompt-vs-brief discrepancies, `.agents/rules/project.md`, implementation plan & requirement matrix | |
| Phase 1 | Antigravity (Gemini) | Monorepo scaffold, CI + gitleaks config, `docs/*`, `packages/core` domain/guardrails + unit tests, Drizzle schema/migrations/seed + seed tests | |
