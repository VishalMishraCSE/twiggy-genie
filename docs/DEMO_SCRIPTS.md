# Standout Features — 1-Minute Demo Scripts

Each standout feature reuses `packages/core` guardrails verbatim.

## S1. Safe Group Order (`/group`)
*What ours adds:* Per-person diet/allergen enforcement (no guest account needed), auto-deletion of guest data on link expiry, `"Feed all of us"` single-restaurant feasibility solver, and exact integer-paise fee/tax splitting (`sum === total`).
1. Log in as `demo.veg@twiggy.local` (Veg, no peanut, Bengaluru).
2. Open **Group Order** → create a link expiring in 30 minutes (`POST /api/groups`).
3. Open the share link in a second tab (no login needed). Join as **Priya** (`jain`, `dairy`, ₹400 cap).
4. Try adding `D0001` (Mysore Masala Dosa, veg but **not** Jain) for **Priya** → blocked (`DIET_BLOCKED`). Add `D0001` for **Host** → succeeds.
5. Click **Feed All of Us** → shows a single open restaurant that satisfies both Host and Priya with exact per-person totals including delivery, packaging, and 5% GST.
6. Note that only the host sees/can execute **Host: Place Group Order**; after expiry, `GET /api/groups/:token` returns `404` and purges guest rows.

## S2. Deterministic Meal Solver (`/solver`)
*What ours adds:* Deterministic search in code over the real 120-restaurant/3,000-dish catalogue — budget means **final payable total** (incl. fees + 5% GST), not sticker sum, with reported solver latency.
1. Open **Meal Solver** (`/solver`).
2. Keep the preset: 4 diners (2 veg, 1 dairy-free veg, 1 non-veg), max payable total `₹900`, max ETA `35`–`45` min.
3. Click **Find Safe Carts** → returns up to 3 complete single-restaurant carts, exact total ≤ budget, every diner checked by `checkDish()`, plus measured `solverLatencyMs`.
4. Drop budget to `₹200` → solver honestly names the exact failing constraint (`exceeds your ₹200 budget`).

## S3. Safety Receipt (`/browse` + `/orders/[id]`)
*What ours adds:* Every dish & cart line shows individual rule checks (`data_integrity`, `diet`, `allergens`, `open`, `eta`, `budget`), `"Why?"` explains the exact blocker, and every view carries the non-guarantee disclaimer — never claiming food is "guaranteed safe".
1. Log in as `demo.veg@twiggy.local` (no peanut) and open **Browse**.
2. Select **Dosa Junction 7 (R007)** → notice `Peanut Chikki` is marked **Blocked**.
3. Click **Why?** → modal lists `✓ diet`, `✕ allergens: Contains restricted allergen(s): peanut`, `✓ open`, plus: *"Based on the restaurant's listed ingredients; cross-contamination cannot be ruled out."*

## S4. Late Order Rescue (`/orders/[id]`)
*What ours adds:* Simulator-driven delay pushes an SSE event with updated ETA and surfaces explicit **Wait** vs **Cancel** (only when lifecycle allows `PLACED`/`ACCEPTED`), never cancelling or reordering without an explicit click.
1. Place an order from Genie Chat or Browse.
2. Open **Orders** → select the active order (notice green **Live SSE** indicator).
3. Click **Demo: Delay +20 min (S4)** → updated ETA and timeline event appear immediately, along with the **Genie Rescue** banner offering **Keep waiting** or **Confirm Cancel** (and hiding cancel once the order reaches `PREPARING`).
