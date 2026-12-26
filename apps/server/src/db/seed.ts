import path from "node:path";
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";
import { runSeed } from "./seed-runner.js";

const { Pool } = pg;

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to run db:seed");
  }
  const datasetDir = path.resolve(import.meta.dirname, "../../../../twiggy_genie_v1");
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const db = drizzle(pool, { schema });
    const summary = await runSeed(db, datasetDir);
    console.log(
      `Seeded ${summary.restaurantsSeeded} restaurants, ${summary.dishesSeeded} dishes, and ensured ${summary.demoUsersSeeded} demo accounts.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
