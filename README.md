# Twiggy Genie

AI-powered food ordering platform with a Commerce API, stateless Streamable HTTP MCP server (`/mcp`), and Genie — a guardrail-enforced ordering agent that operates exclusively over `/mcp`.

> Status: **Phase 5 complete** (M1–M5, G1–G3, S1–S4, Hinglish, Voice, Weather suggestions all built & tested; live LLM evals, Playwright execution, and cloud deployment come in Phase 6).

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
| G2 | Preference memory (`FEATURE_PREFERENCE_MEMORY`) | working (re-checks diet/allergens/open status + UI chips) | `/` & `GET /api/preferences/usuals` |
| G3 | Live order tracking (`FEATURE_LIVE_TRACKING_SSE`) | working (SSE + `Last-Event-ID` replay + reconnect indicator) | `/orders/[id]` |
| S1 | Safe Group Order (`FEATURE_GROUP_ORDER`) | working (per-person checks, feed-all, exact paise split, expiry purge) | `/group` ([demo script](docs/DEMO_SCRIPTS.md)) |
| S2 | Meal Solver (`FEATURE_MEAL_SOLVER`) | working (deterministic search, payable budget, latency reported) | `/solver` ([demo script](docs/DEMO_SCRIPTS.md)) |
| S3 | Safety Receipt (`FEATURE_SAFETY_RECEIPT`) | working (`Why?` modal, per-line checks, non-guarantee disclaimer) | `/browse` ([demo script](docs/DEMO_SCRIPTS.md)) |
| S4 | Late Order Rescue (`FEATURE_LATE_RESCUE`) | working (demo delay → SSE → rescue banner; no auto-cancel) | `/orders/[id]` ([demo script](docs/DEMO_SCRIPTS.md)) |
| Bonus | Hinglish (`FEATURE_HINGLISH`), Voice (`FEATURE_VOICE`), Weather (`FEATURE_WEATHER_SUGGESTIONS`) | working (Hinglish parser + eval suite; Web Speech w/ spoken-yes review bar; Open-Meteo silent fail) | `/`, `evals/src/hinglish.json` |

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
| Phase 5 | Antigravity (Gemini) | Pure core solvers (`safety-receipt.ts`, `group/split.ts`, `solver/meal-solver.ts`), `group_*` Drizzle migration (`0002_thick_triton.sql`), G2/G3/S1–S4/Open-Meteo APIs, web pages (`/solver`, `/group`, `/group/[token]`, `VoiceControls`, S3 modal, S4 rescue banner, G2/weather chips), `docs/DEMO_SCRIPTS.md`, `standout.test.ts` + `phase5-features.test.ts` | |
