import fs from "node:fs";
import path from "node:path";
import "dotenv/config";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import * as schema from "./db/schema.js";
import { runSeed } from "./db/seed-runner.js";

/**
 * Zero-dependency local demo/E2E server backed by in-memory PostgreSQL (PGlite).
 * Use when Docker / Neon DATABASE_URL is not configured locally.
 * Note: production always uses `src/index.ts` with PostgreSQL / Neon.
 */
async function main() {
  const migrationsDir = path.resolve(import.meta.dirname, "../drizzle");
  const datasetDir = path.resolve(import.meta.dirname, "../../../twiggy_genie_v1");

  const client = new PGlite();
  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of sqlFiles) {
    await client.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const db = drizzle(client, { schema });
  const summary = await runSeed(db, datasetDir);
  console.log(
    `[pglite] Migrated & seeded ${summary.restaurantsSeeded} restaurants, ${summary.dishesSeeded} dishes, ${summary.demoUsersSeeded} demo accounts.`,
  );

  const config = loadConfig({
    ...process.env,
    NODE_ENV: "development",
    APP_ORIGIN: process.env.APP_ORIGIN ?? "http://localhost:3000,http://127.0.0.1:3000",
    SIMULATOR_SPEED_MULTIPLIER: process.env.SIMULATOR_SPEED_MULTIPLIER ?? "10",
    // Default to 12:30 IST so daytime restaurants are open during local demos/E2E unless overridden
    SIM_CLOCK_ISO: process.env.SIM_CLOCK_ISO ?? "2026-12-26T07:00:00Z",
  });

  const { app } = await buildApp({
    config,
    db,
    startSimulator: true,
    genieMcpBaseUrl: `http://127.0.0.1:${config.PORT}`,
  });

  const shutdown = async () => {
    await app.close();
    await client.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ port: config.PORT, host: "127.0.0.1" });
  console.log(`[pglite] Twiggy Genie server listening at http://127.0.0.1:${config.PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
