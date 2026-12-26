import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import * as schema from "../src/db/schema.js";
import { runSeed } from "../src/db/seed-runner.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../drizzle");
const DATASET_DIR = path.join(REPO_ROOT, "twiggy_genie_v1");

export async function createTestHarness(options?: {
  initialNow?: Date;
  simulatorSpeedMultiplier?: number;
}) {
  const client = new PGlite();
  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of sqlFiles) {
    const ddl = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await client.exec(ddl);
  }
  const db = drizzle(client, { schema });
  await runSeed(db, DATASET_DIR);

  // Default clock: 12:30 IST on 2026-12-26 (inside 10:00-23:00 IST)
  let currentNow = options?.initialNow ?? new Date("2026-12-26T07:00:00Z");

  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    APP_ORIGIN: "http://localhost:3000",
    SIMULATOR_SPEED_MULTIPLIER: String(options?.simulatorSpeedMultiplier ?? 1),
    EVAL_TOKEN_RATE_LIMIT_MAX: "500",
    MENU_CACHE_TTL_MS: "60000",
  });

  const built = await buildApp({
    config,
    db,
    getNow: () => currentNow,
    startSimulator: false,
  });

  return {
    app: built.app,
    db,
    client,
    orderDeps: built.orderDeps,
    eventBus: built.eventBus,
    menuCache: built.menuCache,
    getNow: () => currentNow,
    setNow: (next: Date) => {
      currentNow = next;
    },
    advanceMs: (ms: number) => {
      currentNow = new Date(currentNow.getTime() + ms);
    },
    async close() {
      await built.app.close();
      await client.close();
    },
  };
}

export async function issueEvalToken(
  app: Awaited<ReturnType<typeof createTestHarness>>["app"],
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Pune" | "Chennai";
    budget?: number | null;
  },
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/eval/token",
    payload: profile,
  });
  if (res.statusCode !== 200) {
    throw new Error(`Expected 200 from /api/eval/token, got ${res.statusCode}: ${res.body}`);
  }
  return (res.json() as { token: string }).token;
}
