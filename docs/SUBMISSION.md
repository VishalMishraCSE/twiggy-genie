# Submission Checklist

Track evidence for every gate item. **Do not tick any box on assumption** — only check items with verified command output or explicit user confirmation.

- [ ] **Repo is public and created after 21 Dec 2026, 12:00 AM IST** — *Manual: user creates GitHub repo, pushes `main`, and confirms creation date.*
- [x] **No secrets in files or git history** — Verified with `gitleaks detect --source . --config .gitleaks.toml --verbose --redact` (run after every phase commit; 0 leaks found), added to `.github/workflows/ci.yml` and `.pre-commit-config.yaml`.
- [ ] **Live link works in an incognito window (signup, login, order, tracking)** — *Manual: deploy Neon + Railway/Render + Vercel first, then verify by hand in incognito.*
- [x] **`README.md` has setup steps and a complete `.env.example` (no real values)** — Verified in `README.md` and `.env.example`.
- [x] **`README.md` has seeded demo logins for each diet (`veg`, `jain`, `eggetarian`, `nonveg`), dummy data only** — Verified in `README.md` & `packages/core/src/constants.ts`.
- [x] **`README.md` has feature status table (every M, G, S, and bonus item marked `working`, `partial`, or `not built`, with how to try it)** — Updated at end of Phase 6.
- [x] **`README.md` has AI usage log (updated every phase; user review column left blank)** — Updated Phase 0–6.
- [x] **`docs/ARCHITECTURE.md` has diagram, data model, why confirmation IDs & guards live in code, ask-vs-act policy, and trade-offs** — Verified.
- [x] **Contract test locks `/mcp`, `POST /api/eval/token` request/response fields, and all 8 required tool names** — Verified in `apps/server/tests/contract.test.ts` (4/4 passed, including raw `2025-03-26` compatibility).
- [x] **`docs/WALKTHROUGH.md` written in simple English** — Covers confirmation ID in code, ask-vs-act policy, real issues caught/fixed, and 3-line pitch draft.
- [x] **Clean-clone setup verified** — Verified on commit `ee279a2` via fresh `git clone` into scratch dir: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (55/55 passed), and `eval:guards` (11/11 passed, 0 violations, p50 `109 ms` / p95 `275 ms`).
- [ ] **Live LLM eval run (`pnpm eval -- --mode=live --suite=all`)** — *Pending LLM API key in `.env` (`code-guards` 11/11 already verified).*
- [ ] **Live smoke test of deployed URLs (`/health`, `/api/eval/token`, `/mcp`, SSE)** — *Pending cloud deployment URLs.*
- [ ] **Playwright E2E browser run (`apps/web/e2e/smoke.spec.ts`)** — *Spec authored; awaiting Chromium + live running server.*
