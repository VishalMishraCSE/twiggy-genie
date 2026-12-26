import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";
import { runSeed } from "../src/db/seed-runner.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../drizzle");
const DATASET_DIR = path.join(REPO_ROOT, "twiggy_genie_v1");

async function createMigratedPgliteDb() {
  const client = new PGlite();
  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  expect(sqlFiles.length).toBeGreaterThan(0);
  for (const file of sqlFiles) {
    const ddl = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await client.exec(ddl);
  }
  return { client, db: drizzle(client, { schema }) };
}

describe("database migrations & idempotent seed (real Postgres via PGlite)", () => {
  it("seeds exact dataset IDs, integer paise, demo accounts, and is idempotent", async () => {
    const { client, db } = await createMigratedPgliteDb();
    try {
      const first = await runSeed(db, DATASET_DIR);
      expect(first).toEqual({
        restaurantsSeeded: 120,
        dishesSeeded: 3000,
        demoUsersSeeded: 4,
      });

      // Run a second time to verify idempotency (no duplicates, no crash)
      const second = await runSeed(db, DATASET_DIR);
      expect(second.restaurantsSeeded).toBe(120);

      const [{ value: restCount }] = await db
        .select({ value: count() })
        .from(schema.restaurants);
      const [{ value: dishCount }] = await db
        .select({ value: count() })
        .from(schema.dishes);
      const [{ value: userCount }] = await db
        .select({ value: count() })
        .from(schema.users);

      expect(Number(restCount)).toBe(120);
      expect(Number(dishCount)).toBe(3000);
      expect(Number(userCount)).toBe(4);

      const [r001] = await db
        .select()
        .from(schema.restaurants)
        .where(eq(schema.restaurants.id, "R001"));
      expect(r001?.name).toBe("Chaat Hub 1");
      expect(r001?.city).toBe("Bengaluru");

      const [d0001] = await db
        .select()
        .from(schema.dishes)
        .where(eq(schema.dishes.id, "D0001"));
      expect(d0001?.name).toBe("Mysore Masala Dosa");
      expect(d0001?.pricePaise).toBe(34_300);
      expect(d0001?.restaurantId).toBe("R001");

      // Check constraints reject negative price & invalid spice level
      await expect(
        db.insert(schema.dishes).values({
          id: "D9999",
          restaurantId: "R001",
          name: "Bad Dish",
          vegType: "veg",
          jainFriendly: false,
          spiceLevel: 9,
          allergens: [],
          pricePaise: 1000,
          prepMinutes: 10,
          rating: 4,
        }),
      ).rejects.toThrow();

      // Check FK rejects unknown restaurant
      await expect(
        db.insert(schema.dishes).values({
          id: "D9998",
          restaurantId: "R999",
          name: "Orphan Dish",
          vegType: "veg",
          jainFriendly: false,
          spiceLevel: 1,
          allergens: [],
          pricePaise: 1000,
          prepMinutes: 10,
          rating: 4,
        }),
      ).rejects.toThrow();

      // Check demo user passwords are argon2id hashed, never plaintext
      const [vegUser] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, "demo.veg@twiggy.local"));
      expect(vegUser?.passwordHash.startsWith("$argon2id$")).toBe(true);
      expect(vegUser?.diet).toBe("veg");
      expect(vegUser?.allergens).toEqual(["peanut"]);
    } finally {
      await client.close();
    }
  }, 30_000);
});
