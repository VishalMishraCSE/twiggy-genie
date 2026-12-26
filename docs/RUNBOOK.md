# Twiggy Genie — Operations Runbook (Free Tier, 3-Month Horizon)

## Live Production Topology (100% Cloudflare Free Plan)

- **Web & Same-Origin Proxy Worker:** `twiggy-genie-web` — https://twiggy-genie-web.twiggy-genie-vishal.workers.dev
- **API, MCP & Durable Objects Worker:** `twiggy-genie-api` — https://twiggy-genie-api.twiggy-genie-vishal.workers.dev
- **Database:** Cloudflare D1 `twiggy-genie-db` (`f0bec007-a868-4fcd-a110-09d7fe0371f1`, region `APAC`, 16 tables + 22 indexes)
- **No keep-awake pings:** Workers and D1 scale to zero; no external uptime pingers are configured so daily quotas stay preserved.

### Deployed Worker Versions (for Rollback)
- Previous working versions (before DO migration):
  - `twiggy-genie-api`: `460b9a78-975b-4dc9-b0bc-82874eb45db4`
  - `twiggy-genie-web`: `fa4af47b-1eef-4cd7-9b5a-025b27e3be0e`
- Current deployed versions (SQLite DOs + full-surface rate limits + crash guards):
  - `twiggy-genie-api`: `9c9874aa-d1be-43b0-bb1b-3d860e4b6b34`
  - `twiggy-genie-web`: `6762eec6-5999-4193-80fc-155e3b2a78ab`

## Verified Free-Plan Limits (Cloudflare Official Docs, Dec 2026)

| Resource | Free Allowance | Reset | How We Stay Safe |
| --- | --- | --- | --- |
| Workers requests | 100,000 / day | 00:00 UTC | Front Worker only authenticates, rate-limits, and forwards |
| Workers front-Worker CPU | **10 ms** / request | per request | PBKDF2 (100k), MCP, and chat loop run inside SQLite DOs |
| SQLite Durable Objects CPU | **30 s** default / request | per request | `AuthDO`, `ChatDO`, `McpDO`, `RateLimitDO` all SQLite-backed |
| SQLite Durable Objects usage | 100,000 req/day, 13,000 GB-s/day, 5M rows read/day, 100k rows written/day, 5 GB storage | 00:00 UTC | Per-conversation/per-user DOs hibernate when idle |
| D1 Database | 5M rows read/day, 100k rows written/day, 500 MB/DB, 5 GB total, 7-day Time Travel | 00:00 UTC | 5-min catalog cache, single daily cleanup Cron |
| Workers AI | 10,000 Neurons / day | 00:00 UTC | `DAILY_AI_TURN_LIMIT = 40/user/day`, `MAX_TOOL_STEPS = 3`, plain-fetch Gemini fallback (`GEMINI_API_KEY`), manual ordering fallback |
| Cron Triggers | 5 / account | n/a | 1 cron (`0 3 * * *` UTC) for daily cleanup only |

## Secrets Configuration (Dashboard Only — Never Commit)

Optional AI fallback secret on `twiggy-genie-api`:
- Set `GEMINI_API_KEY` in **Cloudflare Dashboard → Workers & Pages → `twiggy-genie-api` → Settings → Variables and Secrets** (or `npx wrangler secret put GEMINI_API_KEY --name twiggy-genie-api`).
- Existing required secrets: `COOKIE_SECRET`, `CSRF_SECRET` (already set as encrypted Worker secrets).
- `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite` (plain-text var in `apps/worker/cloudflare.config.ts`; replaces deprecated `gemini-2.5-flash`).

## Health Endpoints

- **`GET /health`:** Zero DB, zero AI, zero DO, skips burst limiter. Use for routine liveness checks.
- **`GET /health/deep`:** Queries D1 (`SELECT COUNT(*) FROM restaurants`), strictly rate-limited to **1 request per 24 hours globally** (`429 + Retry-After`).
- **`GET /ready`:** Cached `60 s` in isolate memory and rate-limited to `30/min/IP` via `RateLimitDO`.

## Rate Limits & Crash Guards (All Return JSON + `Retry-After` + `requestId`)

| Layer / Route | Limit | Purpose |
| --- | --- | --- |
| In-isolate soft burst guard (all routes except `/health`) | `600 req/min/IP` (map capped at `5,000` keys) | Drops floods in `< 0.1 ms` before touching D1/DOs, bounded memory |
| `POST /api/eval/token` | `120 / min / IP` | High enough for automated eval suites, blocks floods |
| `POST /api/auth/signup` | `60 / min / IP` | Supports 30-signup bursts while stopping account spam |
| `POST /api/auth/login` | `40 / min / IP` + `15 / 5 min / email hash` | Blocks credential stuffing and per-account brute force |
| `POST /api/chat` | `100 / min / user` + `40 / day / user` + per-conversation lock (`429`) | Protects Workers AI free quota and prevents interleaved FSM writes |
| `ALL /mcp` | `600 / min / IP` | High enough for multi-step MCP clients, stops abuse |
| `POST /api/solver` | `20 / min / user` | Protects heavy D1 read + combinatorial solver |
| `POST /api/groups` | `20 / min / user` | Prevents group-order spam |
| `/api/groups/:token*` | `60 / min / IP` (`feed-all`: `15 / min / IP`; max `20` guests, `60` items) | Protects unauthenticated share-link endpoints |
| `POST /api/orders*` / `PATCH /api/profile` / `/api/tokens` / `/api/cart*` | `60 / min` (`demo-delay`/`profile`/`tokens`/`suggestions`/`events`: `30 / min`; `cart`: `120 / min`) | Stops write thrashing and Open-Meteo hammering (`10 min` city cache) |
| `RateLimitDO` SQLite pruning | Auto-prunes expired `buckets_v2` rows every 25 inserts | Keeps DO SQLite storage bounded over 3+ months |
| Extra safety nets | JSON `404` handler, `413` body caps (`32 KB`/`64 KB`), `safeJsonParse`, `try/catch` in `ChatDO`/`scheduled()`/`web` worker, `503 + Retry-After: 2` if `RateLimitDO` fails | Eliminates uncaught crashes and HTML error pages |

*(If you ever attach a custom domain zone on Cloudflare Free Plan, you can also enable Cloudflare's 1 free WAF Rate Limiting rule at the edge for extra volumetric protection.)*

## Daily Automated Cleanup (`0 3 * * *` UTC)

Runs `cleanupExpiredData` inside `twiggy-genie-api`'s `scheduled()` handler:
- Deletes expired `sessions` (and revoked > 24h)
- Deletes expired `mcp_tokens` (and revoked > 24h)
- Deletes expired `order_confirmations` (and consumed > 24h)
- Deletes expired `group_orders`
- Deletes empty `carts` untouched for > 7 days
- Deletes `role = 'eval'` users older than 24h (`AND email NOT LIKE 'demo.%'`)
- **Explicitly preserves** all 4 demo accounts (`demo.*@twiggy.local`) and all regular user accounts (`role = 'user'`).

## Backup & Restore (D1)

1. **Record a Time Travel bookmark (7-day PITR on Free Plan):**
   ```bash
   cf d1 time-travel get-bookmark --database-id f0bec007-a868-4fcd-a110-09d7fe0371f1
   ```
2. **Restore D1 to a bookmark or timestamp:**
   ```bash
   cf d1 time-travel restore --database-id f0bec007-a868-4fcd-a110-09d7fe0371f1 --bookmark <BOOKMARK>
   ```
3. **Full catalog re-seed (if starting from a clean D1 DB):**
   - Run `apps/worker/d1/schema.sql` then `apps/worker/d1/generate-seed-sql.ts` (output `seed.sql` is gitignored) and import via the D1 Import API.

## Rollback Procedure

To roll back immediately to a previous Worker version without touching D1 data:
```bash
# List recent versions
cf workers versions list

# Roll back API Worker using Wrangler (or Cloudflare Dashboard -> Deployments -> Rollback)
npx wrangler rollback <VERSION_ID> --name twiggy-genie-api
npx wrangler rollback <VERSION_ID> --name twiggy-genie-web
```
*(In Cloudflare Dashboard: **Workers & Pages → `<worker>` → Deployments → "..." → Rollback to this version** — takes < 5 seconds.)*

## Monthly Maintenance Checks (10 Minutes)

1. Cloudflare Dashboard → **Workers & Pages** → verify daily requests, DO duration, and `exceededCpu` errors = 0.
2. Cloudflare Dashboard → **D1** → verify DB size well below 500 MB (catalog is ~2 MB) and `eval` user count stays small after `03:00 UTC` cleanup.
3. Cloudflare Dashboard → **Workers AI** → check daily Neuron usage vs 10,000/day free cap.
4. Call `GET /health/deep` once to verify D1 connectivity (`restaurants: 120`).
5. Rotate `COOKIE_SECRET` / `CSRF_SECRET` / `GEMINI_API_KEY` immediately if ever suspected leaked.

## Pre-Demo Checklist (5 Minutes Before Judging)

1. `GET https://twiggy-genie-web.twiggy-genie-vishal.workers.dev/health` → HTTP `200`.
2. Open live URL in an **Incognito** window → log in as `demo.veg@twiggy.local` / `TwiggyDemo123!`.
3. Confirm Genie replies smoothly, `/browse` blocks `Peanut Chikki` (`D0156`), and `/solver` returns up to 3 carts.
4. Confirm `POST /api/eval/token` returns `{"token":"..."}` and `/mcp` rejects unauthenticated calls with `401`.
5. Clear any test items left in the demo account's cart.
