# Twiggy Genie

AI-powered food ordering platform with a Commerce API, stateless Streamable HTTP MCP server (`/mcp`), and Genie — a guardrail-enforced ordering agent that operates exclusively over `/mcp`.

> Status: **Phase 4 complete** (Eval harness, deterministic DB/trace grader, 40 dataset + 12 held-out + 8 Hinglish + 11 adversarial suites ready; `code-guards` eval verified 11/11 with 0 violations; live LLM run pending API key in `.env`). Standout/bonus features (**S1–S4, G2, Hinglish, Voice, Weather**) come in Phase 5.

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
Returns `{"token":"..."}` usable as `Authorization: Bearer <token>` against `/mcp`.

## Connecting External MCP Clients (`/mcp`)

The MCP endpoint uses stateless Streamable HTTP (`@modelcontextprotocol/server@2.6.0`, spec `2026-07-28`) with stateless 2025-era compatibility (`legacy: "stateless"`).

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `http://localhost:4000/mcp` (or `<SERVER_URL>/mcp`)
- Header: `Authorization: Bearer <your-token>`

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:4000/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json` via `mcp-remote`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:4000/mcp",
        "--header",
        "Authorization:${TWIGGY_AUTH_HEADER}"
      ],
      "env": {
        "TWIGGY_AUTH_HEADER": "Bearer <your-token>"
      }
    }
  }
}
```

> Note: On a remote MCP server, `acknowledgeHighValue: true` enforces a two-step tool protocol for orders strictly above ₹2,000, and our own Genie web UI enforces two distinct human confirmations in code. However, a server cannot cryptographically prove that a third-party MCP client actually prompted its human user.

## Feature Status

| ID | Feature | Status | How to Try |
| --- | --- | --- | --- |
| M1 | Auth, profile, MCP tokens, `/api/eval/token` | working (API + UI + tests) | `/login`, `/signup`, `/profile` |
| M2 | Commerce API, ETA, IST hours, simulator | working (API + UI + tests) | `/browse`, `/orders`, `commerce-simulator.test.ts` |
| M3 | MCP server (`/mcp`, 10 tools, confirmations) | working (API + 2025 compat + tests) | `contract.test.ts`, `mcp-adversarial.test.ts` |
| M4 | Genie agent (MCP-client-only, FSM gate) | working (code + unit/MCP tests; live LLM needs API key in `.env`) | `/`, `agent-fsm.test.ts`, `agent-mcp.test.ts` |
| M5 | Guardrails in code (`checkDish`, fail-closed) | working (core + MCP + agent + adversarial tests) | `guardrails.test.ts`, `mcp-adversarial.test.ts`, `agent-mcp.test.ts` |
| M6 | Evals (`pnpm eval`, 40 intents + held-out + Hinglish + adversarial) | partial (`eval:guards` 11/11 verified; live LLM run pending API key in `.env`) | `pnpm --filter @twiggy/evals run eval:guards` / `pnpm eval` |
| G1 | Streaming + tool-call trace + live cart | working (built; Playwright spec authored, awaiting browser run) | `/` |
| G2 | Preference memory | not built (Phase 5) | — |
| G3 | Live order tracking (SSE + reconnect) | working (SSE backend + UI reconnect indicator) | `/orders/[id]` |
| S1 | Safe Group Order | not built (Phase 5) | — |
| S2 | Meal Solver | not built (Phase 5) | — |
| S3 | Safety Receipt | not built (Phase 5) | — |
| S4 | Late Order Rescue | partial (backend `demo-delay` endpoint; Genie rescue UX in Phase 5) | `POST /api/orders/:id/demo-delay` |
| Bonus | Hinglish, Voice, Time/Weather suggestions | not built (Phase 5) | — |

## Eval Results

### Deterministic Code-Guards (`eval:guards`, commit `e1c39ee`, real HTTP `/mcp`)

| Mode | Model | Passed | Violations | Avg Tool Calls | p50 Latency | p95 Latency | Cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `code-guards` (`adversarial`, 11 cases) | `deterministic-mcp-check` | **11/11 (100%)** | **0** | 1.0 | 109 ms | 286 ms | $0 |

### Live End-to-End LLM Evals (`40 dataset + 12 held-out + 8 Hinglish + 11 adversarial`)

*Pending LLM API key in `.env` (`GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`). Run `pnpm eval -- --mode=live --suite=all` — raw traces are saved to `evals/reports/*.jsonl` and summary to `evals/reports/latest-live.md`.*

## AI Usage Log

Updated every phase. *The "What I reviewed or changed" column is intentionally left blank for the project owner to fill in.*

| Phase | Tool Used | What It Generated | What I Reviewed or Changed |
| --- | --- | --- | --- |
| Phase 0 | Antigravity (Gemini) | Dataset audit (`twiggy_genie_v1`), prompt-vs-brief discrepancies, `.agents/rules/project.md`, implementation plan & requirement matrix | |
| Phase 1 | Antigravity (Gemini) | Monorepo scaffold, CI + gitleaks config, `docs/*`, `packages/core` domain/guardrails + unit tests, Drizzle schema/migrations/seed + seed tests | |
| Phase 2 | Antigravity (Gemini) | Fastify server, auth/CSRF/tokens, `/api/eval/token`, commerce API, persisted simulator, SSE endpoint, stateless `/mcp` v2 (10 tools + 2025 fallback), contract/isolation/commerce/adversarial tests | |
| Phase 3 | Antigravity (Gemini) | Genie agent (Vercel AI SDK v7, MCP-client-only HTTP `/mcp`, FSM gate, Hinglish/English confirmation parser, tighten-only constraints), `conversations` migration, `POST /api/chat` SSE, Next.js 16 + Tailwind v4 web app (`/` **G1**, `/login`, `/signup`, `/browse`, `/orders`, `/orders/[id]`, `/profile`), Playwright smoke spec, unit/MCP agent tests | |
| Phase 4 | Antigravity (Gemini) | `@twiggy/evals` harness (`run.ts`, deterministic `grader.ts`, `heldout.json`, `hinglish.json`, `adversarial.json`, `grader.test.ts`), real `code-guards` eval run (`11/11`, 0 violations), `docs/EVAL_LOG.md` | |
