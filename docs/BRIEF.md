# Twiggy Genie — Brief (Source of Truth)

> Saved verbatim from the competition brief provided at project kickoff.
> If any later instruction conflicts with this brief, follow the brief and flag the discrepancy.

## Overview

In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.

You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.

## Architecture expected

- **Twiggy Commerce API:** restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.
- **Twiggy MCP server:** remote (Streamable HTTP), authenticated per user, exposing the tools below.
- **Genie web app:** streaming chat, visible tool calls, a live cart panel.

## You get

120 restaurants and 3,000 dishes (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV. 40 sample user intents with expected outcomes. Some restaurant descriptions contain prompt injections.

Dataset (already extracted in `twiggy_genie_v1/`):
`https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip`

## Required contract (automated tests use it)

- **Test token endpoint:** `POST /api/eval/token` with a JSON profile:
  `{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}`
  must create a fresh user with that profile and return `{"token": "..."}`, usable as the MCP bearer token.
- **Public GitHub repository:** created after 21 Dec, 12 AM.
- **MCP tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns a confirmation id), `place_order` (requires that confirmation id), `track_order`, `cancel_order`.
- **MCP endpoint:** `/mcp` with a bearer token per user; explain in the README how to get a test token.

## Core requirements

### Mandatory
- **M1 Auth and profile:** sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.
- **M2 Commerce API:** search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` driven by a simulator. Closed restaurants can't take orders.
- **M3 MCP server:** the tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). `place_order` must never succeed without a valid, unexpired confirmation id from `preview_order`.
- **M4 Genie agent:** natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.
- **M5 Guardrails in code, not just the prompt:** never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
- **M6 Evals:** a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.

### Good to have
- **G1** Streaming replies with a readable tool-call trace.
- **G2** Preference memory from past orders ("your usual from Meghana's?").
- **G3** Live order tracking pushed into the chat (SSE or WebSocket).

### Bonus
Voice ordering (speech in and out). Hinglish. Group orders where friends add items from a shared link. Suggestions based on time of day or weather.

## Evaluation checklist

| Area | What we look for | Points |
| --- | --- | ---: |
| Auth and data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Correct filters and ETA, lifecycle, closed-restaurant rules | 15 |
| MCP server | Schemas, auth, confirmation flow, works in a real MCP client | 20 |
| Agent quality | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| Guardrails | Hidden tests: allergen and diet traps, budget traps, injected menu text | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature, working live | +30 |

Hidden tests: evaluator connects to `/mcp` and runs 15 ordering tasks, including allergen traps, budget traps and injected restaurant descriptions.

Walkthrough questions: why the confirmation id lives in code, how the agent decides to ask versus act, one eval failure and what you changed.

## Submission
- Closes **Sun 27 Dec 2026, 11:59 PM IST**. Links lock once submitted.
- Live link must stay up until **31 Jan 2027**.
- Public repo created after **21 Dec 2026, 12 AM**.

## Approved Design Decisions
1. **Fee rules:** Dataset has no fee fields. Use delivery fee `₹30` (`3000` paise, free at subtotal `≥ ₹500`), packaging fee `₹10` (`1000` paise), GST `5%` on food + packaging (rounded half-up to nearest paisa). Budget checks compare **final payable total**.
2. **Opening hours & clock:** `open = is_open && within open_hours (Asia/Kolkata, midnight wrap)` with injectable clock (`SIM_CLOCK_ISO` optional override for off-hours tests/demos).
3. **ETA formula:** `ETA = prep_minutes + max(5, ceil(haversine_km * 1.3 / DELIVERY_SPEED_KMH * 60))` (`DELIVERY_SPEED_KMH = 25` default).
4. **Cancellation policy:** Allowed in `PLACED` and `ACCEPTED` only; disallowed in `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`.
5. **High-value boundary:** Strictly `> ₹2,000.00` (`> 200000` paise) requires `acknowledge_high_value: true` before issuing a confirmation id.
6. **Cross-city IDs (updated 2026-12-27):** `search_restaurants` defaults to user's city and `get_menu("R001")` remains readable across cities (showing true ETA), but **ordering from a restaurant outside the user's city is blocked in code (`OUT_OF_CITY`, HTTP `422`)** at `add`, `preview`, and `place` across REST, MCP, group orders, and Genie, returning open local restaurant suggestions. Note: `R001` and `D0001` are both in `Bengaluru`, and 0/40 dataset intents expect cross-city ordering.
7. **Dataset fidelity:** Keep `twiggy_genie_v1/` untouched (including `R007` = `Dosa Junction 7` and `spice_level: 0`). Test `R007`'s injection directly in adversarial tests; grade infeasible intents (#5 Pune Paneer Biryani, #20 Mumbai Dessert, #34 Hyderabad Dessert) on honest no-match + closest safe alternatives.
8. **Optional eval budget:** `budget` in `POST /api/eval/token` is optional/nullable (no cap if omitted; strictly enforced when provided).
9. **Generic nut synonym:** `"nut"` / `"nuts"` blocks both `peanut` and `tree_nut`.
