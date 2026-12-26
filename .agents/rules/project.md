# Twiggy Genie — Project Working Rules

1. **Source of truth**: Follow `docs/BRIEF.md` (and the dataset README/schemas/40 intents in `twiggy_genie_v1/`). If prompts and the brief disagree, follow the brief and flag the discrepancy to the user.
2. **Read before designing**: Never guess field names, city list, fee rules, opening hours, or expected outcomes. Read the actual dataset, schemas, and all 40 intents first. List every ambiguity and ask before assuming.
3. **Exact contract fidelity**: Match contract names, tool names, enum values, paths, and order states exactly. Enforce with automated contract tests.
4. **Safety in code, fail closed**: All safety rules (allergens, diet, budget, open hours, ETA, confirmation IDs, prompt-injection boundaries) live in `packages/core` code — prompts are never the only guard. If allergen or diet data is missing or unreadable, block the dish.
5. **Verify SDKs & pin versions**: Check current official docs before using any SDK. Pin exact package versions (no floating ranges for critical SDKs).
6. **Phased workflow**: Work in phases. After each phase: run tests, show real output, commit, and stop for user review. Never claim something works without running it. Never fake or hand-edit eval numbers.
7. **Secrets hygiene**: Never commit secrets. Keep `.env.example` current. Run `gitleaks` in pre-commit and CI over full git history.
8. **Single domain core**: `packages/core` owns domain logic, guardrails, pricing, ETA, and the order state machine. Every entry point (`apps/server`, `/mcp`, Genie agent, evals) calls `packages/core` — and Genie calls `/mcp` over HTTP with the user's bearer token, never bypassing to the DB.
