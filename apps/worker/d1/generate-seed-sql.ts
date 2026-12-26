import fs from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import {
  CITY_CENTROIDS,
  DEMO_ACCOUNTS,
  normalizeUserAllergens,
  rupeesToPaise,
  type City,
} from "@twiggy/core";

const esc = (s: string) => `'${s.replaceAll("'", "''")}'`;

async function pbkdf2Hash(password: string): Promise<string> {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await webcrypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    key,
    256,
  );
  const toHex = (u8: Uint8Array) =>
    [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `pbkdf2$100000$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

async function main() {
  const root = path.resolve(import.meta.dirname, "../../..");
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(root, "twiggy_genie_v1/restaurants.json"), "utf8"),
  ) as Array<{
    id: string; name: string; city: string; cuisine: string; description: string;
    lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
  }>;
  const dishes = JSON.parse(
    fs.readFileSync(path.join(root, "twiggy_genie_v1/dishes.json"), "utf8"),
  ) as Array<{
    id: string; restaurant_id: string; name: string; veg_type: string;
    jain_friendly: boolean; spice_level: number; allergens: string[];
    price: number; prep_minutes: number; rating: number;
  }>;

  const nowIso = "2026-12-26T00:00:00.000Z";
  const lines: string[] = [];

  for (const r of restaurants) {
    lines.push(
      `INSERT OR REPLACE INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band, created_at) VALUES (${esc(r.id)}, ${esc(r.name)}, ${esc(r.city)}, ${esc(r.cuisine)}, ${esc(r.description)}, ${r.lat}, ${r.lng}, ${r.rating}, ${esc(r.open_hours)}, ${r.is_open ? 1 : 0}, ${r.price_band}, ${esc(nowIso)});`,
    );
  }
  for (const d of dishes) {
    const algs = JSON.stringify(normalizeUserAllergens(d.allergens));
    lines.push(
      `INSERT OR REPLACE INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price_paise, prep_minutes, rating) VALUES (${esc(d.id)}, ${esc(d.restaurant_id)}, ${esc(d.name)}, ${esc(d.veg_type)}, ${d.jain_friendly ? 1 : 0}, ${d.spice_level}, ${esc(algs)}, ${rupeesToPaise(d.price)}, ${d.prep_minutes}, ${d.rating});`,
    );
  }
  for (let i = 0; i < DEMO_ACCOUNTS.length; i += 1) {
    const a = DEMO_ACCOUNTS[i]!;
    const coords = CITY_CENTROIDS[a.city as City];
    const hash = await pbkdf2Hash(a.password);
    const id = `demo-user-0000-0000-00000000000${i + 1}`;
    const algs = JSON.stringify(normalizeUserAllergens(a.allergens));
    lines.push(
      `INSERT OR IGNORE INTO users (id, email, password_hash, name, role, address, city, lat, lng, diet, allergens_json, default_budget_paise, created_at, updated_at) VALUES (${esc(id)}, ${esc(a.email.toLowerCase())}, ${esc(hash)}, ${esc(a.name)}, 'user', ${esc(a.address)}, ${esc(a.city)}, ${coords.lat}, ${coords.lng}, ${esc(a.diet)}, ${esc(algs)}, ${a.defaultBudgetPaise}, ${esc(nowIso)}, ${esc(nowIso)});`,
    );
  }

  const outPath = path.join(import.meta.dirname, "seed.sql");
  fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
  console.log(`Generated ${outPath} with ${lines.length} SQL statements.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
