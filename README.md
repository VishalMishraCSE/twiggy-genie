# Twiggy Genie

AI-powered food ordering platform with a Commerce API, stateless Streamable HTTP MCP server (`/mcp`), and Genie — a guardrail-enforced ordering agent that operates exclusively over `/mcp`.

> Status: **LIVE on 100% Cloudflare Free Tier** (`Workers` + `D1` + `Workers AI` + `Workers Static Assets` — zero external API key or Neon DB required!).
>
> - **Live Web App (primary URL — UI + `/api/*` + `/mcp` + `/health` + `/ready`, same-origin):** https://twiggy-genie-web.twiggy-genie-vishal.workers.dev
> - **Direct API / MCP Worker:** https://twiggy-genie-api.twiggy-genie-vishal.workers.dev
> - **Public GitHub Repo:** https://github.com/VishalMishraCSE/twiggy-genie

## Repository Layout

- `packages/core` — Domain logic, guardrails, pricing, ETA, IST hours, order FSM, confirmation crypto, sanitization.
- `apps/worker` — **Production Cloudflare Worker** (Hono, D1 `twiggy-genie-db`, **Workers AI** via `agents/models/ai-sdk`, stateless `/mcp` v2, persisted Genie FSM, WebCrypto PBKDF2-SHA256).
- `apps/server` — Reference Fastify + PostgreSQL/Neon server (argon2id, full test suite including `contract.test.ts` and `mcp-adversarial.test.ts`).
- `apps/web` — Next.js 16 + Tailwind v4 frontend (static export served via Workers Static Assets + same-origin Service Binding proxy `apps/web/worker/index.ts`).
- `evals` — End-to-end eval harness (`40` dataset + `12` held-out + `8` Hinglish + `11` adversarial).
- `twiggy_genie_v1` — Original dataset (120 restaurants, 3,000 dishes, 40 intents).
- `docs/` — [BRIEF.md](docs/BRIEF.md), [ARCHITECTURE.md](docs/ARCHITECTURE.md), [SUBMISSION.md](docs/SUBMISSION.md), [EVAL_LOG.md](docs/EVAL_LOG.md), [WALKTHROUGH.md](docs/WALKTHROUGH.md), [DEMO_SCRIPTS.md](docs/DEMO_SCRIPTS.md).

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
curl -X POST https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token":"..."}` usable as `Authorization: Bearer <token>` against `/mcp` (works on both `twiggy-genie-web` and `twiggy-genie-api`).

## Connecting External MCP Clients (`/mcp`)

The MCP endpoint uses stateless Streamable HTTP (`@modelcontextprotocol/server@2.6.0`, spec `2026-07-28`) with stateless 2025-era compatibility (`legacy: "stateless"`).

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/mcp` (or `http://localhost:4000/mcp` locally)
- Header: `Authorization: Bearer <your-token>`

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/mcp",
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
        "https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/mcp",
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
| M4 | Genie agent (MCP-client-only, FSM gate) | working (**live on Cloudflare Workers AI** `@cf/zai-org/glm-4.7-flash` + Llama 3.3 70B fallback; zero external API key needed!) | `/`, `agent-fsm.test.ts`, `agent-mcp.test.ts` |
| M5 | Guardrails in code (`checkDish`, fail-closed) | working (core + MCP + agent + adversarial tests; live `ALLERGEN_BLOCKED` & `RESTAURANT_CLOSED` verified) | `guardrails.test.ts`, `mcp-adversarial.test.ts`, `agent-mcp.test.ts` |
| M6 | Evals (`pnpm eval`, 40 intents + held-out + Hinglish + adversarial) | partial (`eval:guards` 11/11 verified; live multi-turn LLM sweep not yet executed against Workers AI) | `pnpm --filter @twiggy/evals run eval:guards` / `pnpm eval` |
| G1 | Streaming + tool-call trace + live cart | working (**live Playwright Chromium E2E 2/2 passed** + live Workers AI SSE tool trace verified) | `/` |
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

## Deployment (Live — 100% Cloudflare Free Tier)

Everything runs inside a single Cloudflare account using `cf` CLI v1.4.0 (`cloudflare.config.ts`):

- **Database (`twiggy-genie-db`):** Cloudflare D1 (`APAC` region, 16 tables + 22 indexes, seeded with 120 restaurants, 3,000 dishes, 4 demo accounts).
- **API & MCP Worker (`twiggy-genie-api`):** `apps/worker` (`https://twiggy-genie-api.twiggy-genie-vishal.workers.dev`). Bound to `DB` (D1), `AI` (**Workers AI** — primary `@cf/zai-org/glm-4.7-flash`, fallback `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, zero external key needed; optional `GOOGLE_GENERATIVE_AI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` supported in Worker Secrets), plus encrypted `COOKIE_SECRET` and `CSRF_SECRET`.
- **Web & Same-Origin Proxy Worker (`twiggy-genie-web`):** `apps/web` (`https://twiggy-genie-web.twiggy-genie-vishal.workers.dev`). Serves the Next.js 16 static export via Workers Static Assets (`ASSETS` binding), rewrites Next.js 16 dot-joined RSC payloads and dynamic `/orders/:id` & `/group/:token` routes, and proxies `/api/*`, `/mcp`, `/health`, and `/ready` via Service Binding (`API` → `twiggy-genie-api`) so cookies and CSRF are 100% first-party (Incognito-safe).

```bash
# Rebuild and redeploy API Worker
Push-Location apps/worker; cf deploy; Pop-Location

# Rebuild static Web export (same-origin) and deploy Web proxy Worker
$env:STATIC_EXPORT="true"
$env:NEXT_PUBLIC_API_BASE_URL="https://twiggy-genie-web.twiggy-genie-vishal.workers.dev"
pnpm --filter @twiggy/web build
Push-Location apps/web; .\node_modules\.bin\vite.cmd build; cf deploy --prebuilt; Pop-Location
```

*(Alternative Docker / Neon / Railway / Render / Vercel manifests are also retained in `Dockerfile`, `railway.json`, `render.yaml`, and `apps/web/vercel.json` for `apps/server`.)*

## Final Requirement Matrix & Evidence

| ID | Area | Status | Evidence |
| --- | --- | --- | --- |
| M1 | Auth (argon2id PG / PBKDF2-SHA256 CF, httpOnly, CSRF), profile, MCP tokens, `/api/eval/token` | **PASS (live CF + local)** | `security-isolation.test.ts`, `contract.test.ts`, live cookie login + `/api/auth/me` + `/api/eval/token` `200` |
| M2 | Commerce API, filters, ETA, IST hours (midnight wrap), closed checks, simulator | **PASS (live CF + local)** | `domain.test.ts`, `commerce-simulator.test.ts`, live `R013` → `RESTAURANT_CLOSED` |
| M3 | `/mcp` v2 stateless Streamable HTTP + 2025 compat, 10 tools, atomic confirmations | **PASS (live CF + local)** | `contract.test.ts` (4/4), `mcp-adversarial.test.ts` (3/3), live `401`/10 tools/idempotent replay/`CANCELLED` |
| M4 | Genie agent (MCP-client-only HTTP, FSM gate, tighten-only constraints, Workers AI) | **PASS (live CF + local)** | `agent-fsm.test.ts` (7/7), `agent-mcp.test.ts` (2/2), live Workers AI streamed reply + `search_restaurants` (`23ms`) |
| M5 | Guardrails in code (`checkDish`, fail-closed, synonyms, ₹2,000 gate, injection strip) | **PASS (live CF + local)** | `guardrails.test.ts` (10/10), `eval:guards` (11/11), live `D0010` → `ALLERGEN_BLOCKED`, live `code-guard` refusal |
| M6 | Evals (`pnpm eval`, 40 dataset + 12 held-out + 8 Hinglish + 11 adversarial) | **PARTIAL** | `grader.test.ts` (2/2), `eval:guards` (11/11, 0 violations); **full live multi-turn LLM sweep pending** |
| G1 | Streaming replies + readable tool-call trace + live cart panel | **PASS (live CF E2E)** | `apps/web/e2e/smoke.spec.ts` (`2/2` passed live against Cloudflare) |
| G2 | Preference memory (`"your usual from X?"`) w/ safety re-checks | **PASS (live CF + local)** | `phase5-features.test.ts`, `/api/preferences/usuals` |
| G3 | Live order tracking over SSE with `Last-Event-ID` reconnect | **PASS (live CF + local)** | `phase5-features.test.ts`, `security-isolation.test.ts`, `/orders/view?id=...` |
| S1 | Safe Group Order (guest guardrails, feed-all, exact paise split, expiry purge) | **PASS (live CF E2E)** | `standout.test.ts`, `phase5-features.test.ts`, live Playwright `DIET_BLOCKED` for Priya |
| S2 | Deterministic Meal Solver (final payable budget, ≤ 3 carts, latency reported) | **PASS (live CF E2E)** | `standout.test.ts`, `phase5-features.test.ts`, live Playwright `/solver` |
| S3 | Safety Receipt (`Why?` modal, per-line checks, non-guarantee disclaimer) | **PASS (live CF E2E)** | `standout.test.ts`, `phase5-features.test.ts`, live Playwright `Why?` modal on `Peanut Chikki` |
| S4 | Late Order Rescue (demo delay → SSE → wait/cancel, no auto-cancel) | **PASS (live CF + local)** | `phase5-features.test.ts`, `/orders/view?id=...` |
| B1 | Hinglish (normalizer, parser, constraints, eval suite) | **PASS (local + live guard)** | `guardrails.test.ts`, `agent-fsm.test.ts`, `evals/src/hinglish.json` |
| B2 | Voice in/out (Web Speech API, text fallback, spoken-yes review gate) | **PASS (build)** | `apps/web/src/components/VoiceControls.tsx` |
| B3 | Time-of-day & Open-Meteo weather suggestions (fail silently) | **PASS (live CF + local)** | `phase5-features.test.ts`, `/api/suggestions` |
| Eng | CI, gitleaks, Cloudflare configs, docs, WALKTHROUGH, DEMO_SCRIPTS | **PASS (live CF + local)** | `.github/workflows/ci.yml`, `gitleaks detect` clean, `docs/*` |

## Known Gaps & Pending External Actions

1. **Full live LLM eval sweep (`M6`):** `eval:guards` (11/11, 0 violations) and live Workers AI single-turn chat + tool-calling are verified. Running the full multi-turn suite (`40` dataset + `12` held-out + `8` Hinglish + `11` adversarial) via `pnpm eval -- --mode=live --suite=all` remains to be run and logged in [docs/EVAL_LOG.md](docs/EVAL_LOG.md) (note: Workers AI Free Plan provides 10,000 Neurons/day; an optional Gemini/Groq/OpenRouter secret can also be added if higher throughput is desired).
2. **Manual incognito check:** Automated headless Chromium E2E passed `2/2` on the live Cloudflare URL, and first-party same-origin proxying avoids third-party cookie blocking — please still perform a quick manual signup/login/order/track check in an Incognito window before submitting.
3. **Workers Free Plan notes:** `apps/worker` uses WebCrypto PBKDF2-SHA256 (100k iterations, BoringSSL native) instead of native C++ `argon2id` to stay within the 10 ms Workers Free CPU limit; `apps/worker` currently relies on opportunistic `tickSimulator` on order reads rather than a Cron Trigger, and relies on Cloudflare platform protections rather than a custom global distributed rate limiter.
4. **Remote MCP human-confirmation limit:** A remote MCP server enforces a two-step `acknowledgeHighValue: true` protocol above `₹2,000`, and our first-party Genie UI enforces two distinct human confirmations in code, but a server cannot cryptographically prove an arbitrary third-party MCP client asked its human user.
5. **Dataset anomalies preserved untouched:** `spice_level` includes `0`; `price_band` is `1–3`; no fee fields exist (we use our documented fee schedule); Intent #6 asks for `"Spice House 7"` (`R007` is `Dosa Junction 7`); Intent #5 (Pune Paneer Biryani) and Intents #20/#34 (Mumbai/Hyderabad Desserts) have zero matching items in those cities; only 13 unique texts repeat across the 40 intents.
6. **AI usage log review column:** Left blank below for the project owner to fill in honestly.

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
| Phase 6 | Antigravity (Gemini) | `Dockerfile`, `railway.json`, `render.yaml`, `apps/web/vercel.json`, `docs/WALKTHROUGH.md`, updated `docs/SUBMISSION.md`, `.env.example` flags defaulted `true`, final `README.md` deploy guide/matrix/known gaps, clean-clone verification, `dev:pglite` local runner, fixed `BoolFlagSchema` default, `pre-commit` hook install, full Playwright Chromium E2E (`2/2` passed) | |
| Phase 7 | Antigravity (Gemini) | 100% Cloudflare Free Tier deployment (`apps/worker` Hono + D1 `twiggy-genie-db` + **Workers AI** via `agents/models/ai-sdk` + full D1-persisted Genie FSM + group-order `orders` creation; `apps/web` same-origin proxy Worker + `ASSETS` binding + Next.js 16 static RSC rewrite + `orders/view` & `group/view` shells); live smoke tests (`/health`, `/ready`, `/api/eval/token`, `/mcp`, `ALLERGEN_BLOCKED`, `RESTAURANT_CLOSED`, idempotent replay, live Workers AI tool call) & live Playwright Chromium E2E (`2/2` passed) | |
