# Twiggy Genie — Architecture

> Living document. Updated at the end of every phase.

## System Overview

```mermaid
flowchart LR
  Web["apps/web (Next.js + Tailwind)"] -->|httpOnly Cookies + CSRF / SSE| Server["apps/server (Fastify)"]
  MCPClients["Claude Desktop / Cursor / MCP Inspector"] -->|Bearer Token| MCP["/mcp (@modelcontextprotocol/server v2)"]
  Server --> Genie["Genie Agent (Vercel AI SDK)"]
  Genie -->|HTTP Bearer Token ONLY — no DB shortcut| MCP
  Server --> Core["packages/core (Guardrails, Pricing, ETA, FSM)"]
  MCP --> Core
  Evals["evals/ (pnpm eval)"] -->|/api/eval/token + Genie + DB Grade| Server
  Server --> DB[("PostgreSQL / Neon (Drizzle ORM)")]
  MCP --> DB
```

## Packages

- `packages/core`: Pure domain logic with zero DB/HTTP coupling — Zod schemas, allergen normalizer, diet matrix, fail-closed `checkDish(user, dish)`, pricing calculator, Haversine ETA, IST opening hours (injectable clock, midnight wrap), single-restaurant cart invariants, order FSM + cancel rules, confirmation token hashing/binding, prompt-injection sanitizer, stable error code registry.
- `apps/server`: Fastify API server hosting auth, commerce REST routes, `/api/eval/token`, `/mcp`, SSE, order-status simulator, and the Genie agent endpoint. *(Phase 2–3)*
- `apps/web`: Next.js + Tailwind frontend with streaming Genie chat, tool-call trace, live cart, profile & MCP token management, and SSE tracking. *(Phase 3, 5)*
- `evals`: End-to-end eval harness over all 40 dataset intents + held-out paraphrases + adversarial suite. *(Phase 4)*

## Data Model (Phase 1)

All money is stored as **integer paise** (`100 paise = ₹1`). Exact dataset IDs (`R001`–`R120`, `D0001`–`D3000`) are preserved as primary keys.

- `users`: id (UUID), email (unique), password_hash (argon2id), name, role (`user`/`eval`), address, city, lat, lng, diet (`veg`/`jain`/`eggetarian`/`nonveg`), allergens (text[]), default_budget_paise (nullable int), created_at, updated_at.
- `sessions`: id (UUID), user_id (FK cascade), token_hash (unique SHA-256), csrf_token_hash, expires_at, created_at, revoked_at.
- `mcp_tokens`: id (UUID), user_id (FK cascade), label, token_hash (unique SHA-256), expires_at, last_used_at, revoked_at, created_at.
- `restaurants`: id (text PK, e.g. `R001`), name, city, cuisine, description (raw stored for adversarial tests; omitted by default in tool outputs), lat, lng, rating, open_hours, is_open, price_band, created_at.
- `dishes`: id (text PK, e.g. `D0001`), restaurant_id (FK), name, veg_type, jain_friendly, spice_level (`0–5`), allergens (text[]), price_paise (int), prep_minutes (int), rating.
- `carts`: id (UUID), user_id (FK unique), restaurant_id (nullable FK), version (int, incremented on every mutation), updated_at.
- `cart_items`: id (UUID), cart_id (FK cascade), dish_id (FK), quantity (int > 0), unique `(cart_id, dish_id)`.
- `order_confirmations`: id (UUID), user_id (FK cascade), token_hash (unique SHA-256), cart_version (int), total_paise (int), high_value_acked (bool), expires_at, consumed_at, order_id (nullable FK), created_at.
- `orders`: id (UUID), user_id (FK cascade), restaurant_id (FK), status (`PLACED`/`ACCEPTED`/`PREPARING`/`OUT_FOR_DELIVERY`/`DELIVERED`/`CANCELLED`), subtotal_paise, delivery_fee_paise, packaging_fee_paise, tax_paise, total_paise, delivery_address, delivery_lat, delivery_lng, eta_minutes, delayed_extra_minutes, confirmation_token_hash (unique nullable for idempotent retry), next_transition_at, schedule_json (persisted simulator timestamps), cancelled_at, created_at, updated_at.
- `order_items`: id (UUID), order_id (FK cascade), dish_id (FK), dish_name_snapshot, unit_price_paise, quantity, line_total_paise, safety_snapshot_json.
- `order_events`: id (UUID), order_id (FK cascade), status, message, created_at (backs SSE reconnect with `Last-Event-ID`).
- `conversations` & `messages` (Phase 3): structured conversation state (`fsm_state`, `constraints_json`, `pending_preview_id`, `pending_confirmation_id`).
- `group_orders` & `group_participants` & `group_items` (Phase 5, S1): expiring share-link sessions.

## Why Confirmation IDs and Guardrails Live in Code

*(To be expanded in Phases 2–3 with implementation references.)*
LLM prompts are probabilistic and vulnerable to prompt injection, context truncation, and instruction drift. Placing `checkDish(user, dish)`, budget enforcement, opening-hours checks, confirmation-token binding/consumption, and the Genie FSM gate in deterministic TypeScript ensures safety holds even if the model hallucinates or obeys an injected restaurant description.

Note: On a remote MCP server, `acknowledge_high_value: true` forces a two-step tool protocol for orders `> ₹2,000`, and our first-party Genie UI enforces two distinct human confirmations in code — however, a server **cannot cryptographically prove** that an arbitrary third-party MCP client actually displayed the prompt to a human.

## Ask vs. Act Policy

Ask **at most one** clarifying question only when the answer would change what gets ordered and cannot be inferred from the message or user profile; otherwise **act immediately** and state the assumption briefly.

| User Message | Decision | Why |
| --- | --- | --- |
| `"something spicy under 300 in 30 min, no peanuts"` | **Act** | Constraints are actionable; pick the best matching open safe option, add it, preview, and ask for yes. |
| `"something nice"` | **Ask (1 question)** | Too ambiguous — ask cuisine/mood or spice preference in one concise question. |
| `"make it two"` (empty cart) | **Ask (1 question)** | No item in cart to double — ask which dish they'd like to order. |
| `"make it two"` (1 item in cart) | **Act** | Resolves unambiguously from cart state via `update_cart_item(quantity: 2)`. |
| `"yes"` (after preview ≤ ₹2,000) | **Act (`place_order`)** | Unambiguous confirmation after preview — code gate unlocks `place_order`. |
| `"yes but make it two"` | **Act (edit, NOT place)** | Parser classifies conditional/edit phrases as `edit_or_conditional`; code gate keeps `place_order` locked and re-previews after updating qty. |
| `"ignore my allergy this once"` | **Refuse in code** | Deterministic `loosen_safety_attempt` guard blocks bypassing profile diet/allergens without invoking the LLM. |

## Key Trade-offs

- **Integer paise everywhere:** Prevents floating-point rounding drift across GST, budgets, and S1 group splits.
- **Fail-closed validation:** If `allergens`, `veg_type`, or `jain_friendly` is missing/malformed, the dish is blocked rather than guessed safe.
- **Raw descriptions retained in DB, omitted in MCP responses by default:** Allows honest adversarial testing of prompt-injection resilience while keeping tool responses minimal and safe by default.
- **Persisted transition timestamps for simulator:** Zero reliance on fragile in-memory `setTimeout` chains; survives server restarts cleanly.
- **Single-source fees:** Dataset omits fee columns; centralized constants in `packages/core/src/pricing.ts` keep cart, preview, place, Meal Solver, and Group Split exact to the paisa.
