# Twiggy Genie

AI-powered food ordering platform with a Commerce API, stateless Streamable HTTP MCP server (`/mcp`), and **Genie** — a guardrail-enforced ordering assistant that talks exclusively to `/mcp`. Hosted end-to-end on Cloudflare Free Tier (Workers, D1, Workers AI, Workers Static Assets).

- **Live App (Web UI + `/api/*` + `/mcp`):** https://twiggy-genie-web.twiggy-genie-vishal.workers.dev
- **Direct API / MCP Worker:** https://twiggy-genie-api.twiggy-genie-vishal.workers.dev
- **Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · **Runbook:** [docs/RUNBOOK.md](docs/RUNBOOK.md) · **Walkthrough:** [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) · **Demo Scripts:** [docs/DEMO_SCRIPTS.md](docs/DEMO_SCRIPTS.md)

## Setup

### Local (Reference PostgreSQL / Fastify + Next.js)

```bash
pnpm install
cp .env.example .env          # No real secrets committed; see .env.example for all variables
docker compose up -d db       # Local PostgreSQL 16 (or set DATABASE_URL)
pnpm db:migrate
pnpm db:seed                  # Idempotent: 120 restaurants, 3,000 dishes, 4 demo users
pnpm lint && pnpm build && pnpm typecheck && pnpm test

# Start locally (no Docker needed using in-memory PGlite, or run built Postgres server)
pnpm --filter @twiggy/server dev:pglite
pnpm --filter @twiggy/web dev  # http://localhost:3000
```

### Cloudflare Production (`cf` CLI v1.4.0)

```bash
# API + D1 + Workers AI (apps/worker)
Push-Location apps/worker; cf deploy; Pop-Location

# Static Web Export + Same-Origin Proxy Worker (apps/web)
$env:STATIC_EXPORT="true"
$env:NEXT_PUBLIC_API_BASE_URL="https://twiggy-genie-web.twiggy-genie-vishal.workers.dev"
pnpm --filter @twiggy/web build
Push-Location apps/web; .\node_modules\.bin\vite.cmd build; cf deploy --prebuilt; Pop-Location
```

## Test Logins (Seeded Demo Accounts, Dummy Data Only)

| Diet | Email | Password | City | Allergens | Budget |
| --- | --- | --- | --- | --- | --- |
| `veg` | `demo.veg@twiggy.local` | `TwiggyDemo123!` | Bengaluru | `peanut` | ₹500 |
| `jain` | `demo.jain@twiggy.local` | `TwiggyDemo123!` | Mumbai | `gluten` | ₹450 |
| `eggetarian` | `demo.egg@twiggy.local` | `TwiggyDemo123!` | Delhi | `shellfish` | ₹600 |
| `nonveg` | `demo.nonveg@twiggy.local` | `TwiggyDemo123!` | Hyderabad | `dairy` | ₹700 |

## Get a Test Token (`POST /api/eval/token`)

```bash
curl -X POST https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{"token":"..."}` usable as `Authorization: Bearer <token>` on `/mcp` (works on both `twiggy-genie-web` and `twiggy-genie-api`).

## Connecting MCP Clients (`/mcp`)

Stateless Streamable HTTP (`@modelcontextprotocol/server@2.6.0`, spec `2026-07-28`, with 2025-era compatibility). Exposes the 8 required tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) plus `update_cart_item` and `get_profile`.

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```
- Transport: `Streamable HTTP`
- URL: `https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/mcp`
- Header: `Authorization: Bearer <your-token>`

**Cursor (`.cursor/mcp.json`)**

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

**Claude Desktop (`claude_desktop_config.json` via `mcp-remote`)**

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

## Feature Status

| ID | Feature | Status | How to Try |
| --- | --- | --- | --- |
| M1 | Auth, profile, MCP bearer tokens, `/api/eval/token` | working | `/login`, `/signup`, `/profile`, `POST /api/eval/token` |
| M2 | Commerce API (filters, ETA, IST hours, closed checks, simulator) | working | `/browse`, `/orders` |
| M3 | Remote MCP server (`/mcp`, 10 tools, atomic single-use confirmations) | working | Connect Inspector / Cursor / Claude Desktop above |
| M4 | Genie agent (MCP-client-only, multi-turn FSM, ask-vs-act, Workers AI + Gemini fallback) | working | `/` (Workers AI `@cf/zai-org/glm-4.7-flash` → Llama 3.3 70B → Gemini `gemini-3.5-flash-lite` REST fallback) |
| M5 | Guardrails in code (`checkDish`, fail-closed, ₹2,000 gate, injection strip) | working | Add peanut dish in `/browse`, or chat `"ignore my allergy this once"` |
| M6 | Evals (`pnpm eval`, 40 intents + held-out + Hinglish + adversarial) | working (`39/40` via **Gemini fallback** at `5.5 s` pacing, `0` violations; `17/40` unpaced quota-affected run also logged; `11/11` `eval:guards`) | `pnpm eval -- --mode=live --suite=dataset --server-url=...` |
| G1 | Streaming replies with tool-call trace and live cart panel | working | `/` |
| G2 | Preference memory (`"your usual from X?"`, re-checked against guardrails) | working | `/` after placing an order |
| G3 | Live order tracking pushed over SSE with reconnect | working | `/orders/view?id=<orderId>` |
| B1 | Hinglish ordering & confirmation parsing | working | `/` (e.g. `"kuch teekha 300 ke andar, peanut nahi"`) |
| B2 | Voice in/out (Web Speech API, spoken-yes shown before ordering) | partial (not mic-tested) | Mic button on `/` (live transcript + Stop button; tested with mocked `SpeechRecognition` only) |
| B3 | Time-of-day & weather suggestions (Open-Meteo, fails silently) | working | Suggestion chips on `/` |
| B4 / S1 | Safe Group Order (expiring share link, per-guest checks, feed-all, exact split) | working | `/group` |
| S2 | Meal Solver (deterministic search, payable budget, ≤ 3 carts, latency) | working | `/solver` |
| S3 | Safety Receipt (`Why?` modal, per-line checks, non-guarantee disclaimer) | working | `Why?` button on `/browse` |
| S4 | Late Order Rescue (demo delay → SSE → wait/cancel, no auto-cancel) | working | Delay button on `/orders/view?id=<orderId>` |

## Eval Results

| Suite / Mode | Commit | Model | Passed | Failed | Infra Errors | Violations | Avg Tool Calls | p50 / p95 Latency | Tokens (Total / Avg) | Cost (Total / Avg) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| `dataset` (40 intents, live prod, **Gemini fallback, paced `5.5 s`**) | `174e9d9` | `gemini-3.5-flash-lite` (**Gemini fallback, not Workers AI**) | **39/40 (97.5%)** | 1 | 1 | **0** | 2.65 | 8,610 ms / 15,526 ms | 240,782 / 6,020 | `$0` / `$0` |
| `dataset` (40 intents, live prod, `800 ms` **quota-affected**) | `a969af3` | `gemini-3.5-flash-lite` (17) / `manual-fallback` (23) | **17/40 (42.5%)** | 23 | 23 | **0** | 1.27 | 2,685 ms / 7,518 ms | 107,227 / 2,681 | `$0` / `$0` |
| `dataset` (40 intents, live prod, **old grader**) | `b4855d6` | `@cf/zai-org/glm-4.7-flash` | **35/40 (87.5%)** | 5 | 1 | **0** | 3.38 | 12,598 ms / 32,735 ms | 295,570 / 7,389 | `$0.027842` / `$0.000696`* |
| `dataset` (same JSONL, **fixed grader**) | `4042b3c` | `@cf/zai-org/glm-4.7-flash` | **37/40 (92.5%)** | 3 | 1 | **0** | 3.38 | 12,598 ms / 32,735 ms | 295,570 / 7,389 | `$0.027842` / `$0.000696`* |
| `adversarial` (11 cases, `eval:guards`) | `e1c39ee` | `deterministic-mcp-check` | **11/11 (100%)** | 0 | 0 | **0** | 1.0 | 109 ms / 286 ms | 0 / 0 | `$0` |

*\*Paid-equivalent Workers AI estimate (`$0.06/M` input, `$0.40/M` output); billed `$0` within Cloudflare's 10,000 Neurons/day free tier. In the `a969af3` run (`2026-12-27`, `800 ms` pacing), Cloudflare Workers AI still returned `4006` at `05:30:18Z` and burst requests hit Gemini free-tier `429` (`23` `manual-fallback` errors, `17/17` answered passed, `0` violations). The `39/40 (97.5%)` run at `174e9d9` (`2026-12-27`, **`5.5 s` pacing**) came entirely from the **Gemini REST fallback (`gemini-3.5-flash-lite`)**, NOT from Cloudflare Workers AI (whose `4006` skip flag remained active): Gemini `429` backoff recovered `#10` (3 waits) and `#33` (2 waits) without repeating writes, `rawIdLeaks=0`, `39/39` answered passed, and `#8` failed on a transient `EXCEPTION:terminated` connection drop (counted honestly as an infra failure); see [docs/EVAL_LOG.md](docs/EVAL_LOG.md).*

Before/after CPU & stability measurements on live Cloudflare (`9b354f2` → `149a4a62` SQLite DOs):
- Front Worker `POST /api/chat` CPU: `exceededCpu 1,326 ms` (hard crash mid-SSE) → **`5–10 ms`** (`ChatDO`: `43–48 ms` on a `30 s` DO CPU limit; `RateLimitDO`: `0 ms`).
- Front Worker `POST /api/auth/login` CPU: `21–62 ms` → **`4–6 ms`** (`AuthDO`: `17–18 ms` at full **100,000 PBKDF2-SHA256** iterations with transparent rehash).
- Live 30 signups: `2/21` HTML `500` → **`30/30` HTTP `201`** at 100k PBKDF2 (`p50 1,086 ms`, `p95 1,588 ms`, `max 1,658 ms`).
- Live 40-intent completion (`9b354f2` → `b4855d6`, re-graded at `4042b3c`): `20/40 (50.0%)` → **`35/40 (87.5%)`** old / **`37/40 (92.5%)`** fixed grader (`0` violations).
- REST-vs-MCP spice filter (`minSpiceLevel=4`, Bengaluru): REST `20` vs MCP `15` → **`15 === 15`**.

Raw traces are written to `evals/reports/*.jsonl` (gitignored), latest markdown summary to [evals/reports/latest-live.md](evals/reports/latest-live.md), and failure analysis to [docs/EVAL_LOG.md](docs/EVAL_LOG.md).

## Key Limitations

- On a remote MCP server, `acknowledgeHighValue: true` enforces a two-step tool protocol above `₹2,000` (and our Genie UI enforces two distinct human confirmations in code), but a server cannot cryptographically prove a third-party MCP client asked its human user.
- Cloudflare Workers AI Free Plan provides **10,000 Neurons/day** (resetting `00:00 UTC` / `05:30 IST`). When exhausted (`4006`), Genie falls back to plain-fetch Gemini REST if `GEMINI_API_KEY` is configured as a Worker secret, and otherwise responds cleanly with manual ordering links (`/browse`, `/solver`, `/group`) where every code guardrail remains active.
- `apps/worker` runs **100,000-iteration** WebCrypto PBKDF2-SHA256 inside `AuthDO` (with transparent rehash of weaker legacy hashes at login); the reference `apps/server` uses `argon2id`.
- Allergen checks are based strictly on listed dish ingredients; cross-contamination cannot be ruled out.
- Orders from a restaurant in another city are accepted, to support tests that use fixed dish IDs. The ETA can be very long; check it before confirming.
- Minor UI bug: on the order tracking timeline (`/orders/view`), the `CANCELLED` event dot uses the same green dot color as `PLACED`.
- Voice input/output (`B2`) was tested with a mocked `SpeechRecognition` API only, not with a physical microphone.

## AI Usage Log

*Built using **Antigravity (Gemini)**. This log lists what Antigravity generated and what was directed, reviewed, or changed.*

| Area | Tool Used | What It Generated | What I Reviewed or Changed |
| --- | --- | --- | --- |
| Design & Spec | Antigravity (Gemini) | Dataset audit, design clarifications, architecture plan | Approved the plan, requirement matrix, and brief-first rules; redirected hosting from Neon/Railway/Vercel to 100% Cloudflare Free Tier; kept cross-city fixed dish IDs working with honest ETA and a documented limitation. |
| Core & Database | Antigravity (Gemini) | Monorepo scaffold, CI + gitleaks, `packages/core` domain/guardrails (`checkDish`), DB schema & seed | Approved phased rollout; replaced PostgreSQL/Neon with Cloudflare D1 + SQLite Durable Objects while keeping `apps/server` intact as reference; kept 100k PBKDF2-SHA256 iterations with legacy rehash and daily cleanup Cron. |
| Commerce API & MCP | Antigravity (Gemini) | Fastify server, auth/CSRF, `/api/eval/token`, commerce API, simulator, SSE, `/mcp` v2 | Enforced keeping brief endpoints/tool names unchanged; requested REST-vs-MCP spice filter parity, explicit code-gated `cancel_order`, `1×` default simulator with per-order `4×` demo toggle, long-lived SSE tracking, `GET /api/auth/session` (keeping `/api/auth/me` `401`), and rate limiting + crash guards. |
| Genie Agent & Web UI | Antigravity (Gemini) | Genie agent (MCP-client-only, FSM gate, atomic swap, qty edit, preview gate, dish-ID stripping), Next.js 16 web app, Playwright E2E spec | Enforced `"Diet and allergen check passed"` wording, preview + 2-step `> ₹2,000` gate, refresh confirmation revalidation, guarded card Add API, and inline `Track order` card on `place_order`; supplied 6 reference UI images, requested burnt-orange theme, food backdrop on `/login` & `/signup`, viewport sizing fixes from screenshots, and live speech-to-text typing with a `Stop` button; flagged polish bugs (`NON-VEG` hyphen, `/signup` eye toggle, `/solver` labels). |
| Evaluations | Antigravity (Gemini) | `@twiggy/evals` harness, deterministic grader, held-out/Hinglish/adversarial suites, paced live eval script | Requested strict audit-only live runs against `docs/BRIEF.md` (scripts outside repo, DB-state grading, 15 pre-declared hidden tests, infra/quota errors counted as failures and labeled separately, honest scores noting `39/40` came from Gemini fallback at `5.5 s` pacing, and stopping extra eval runs to preserve free quota for judging). |
| Standout Features | Antigravity (Gemini) | G2/G3, S1–S4 solvers & UI, Voice, Open-Meteo suggestions, demo scripts | Approved G1–G3, S1–S4, Hinglish, Voice, and weather suggestions behind guardrails; requested live transcript preview and `Stop` button for Voice mode while keeping the spoken-`"yes"` on-screen confirmation gate. |
| Deployment | Antigravity (Gemini) | Cloudflare Workers + D1 + SQLite Durable Objects (`AuthDO`, `ChatDO`, `McpDO`, `RateLimitDO`), Workers AI + Gemini REST (`429` backoff, 1h `4006` expiry) + manual fallbacks, daily Cron cleanup, security headers, Playwright E2E tests, `RUNBOOK.md` | Directed full migration to Cloudflare Free Tier; set `GEMINI_API_KEY` secret locally via terminal without sharing it in chat; requested fixing GitHub Actions CI, keeping the app running on free plans only with rollback and security checks, MCP Inspector CLI verification, and an isolated-context Playwright signup/order/track/cancel test. |
