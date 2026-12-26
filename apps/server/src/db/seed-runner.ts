import fs from "node:fs";
import path from "node:path";
import {
  CITY_CENTROIDS,
  DEMO_ACCOUNTS,
  normalizeUserAllergens,
  rupeesToPaise,
  type City,
  type Diet,
  type VegType,
} from "@twiggy/core";
import argon2 from "argon2";
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "./schema.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface SeedSummary {
  restaurantsSeeded: number;
  dishesSeeded: number;
  demoUsersSeeded: number;
}

/**
 * Idempotent database seed reading directly from twiggy_genie_v1/.
 * Preserves exact dataset IDs (R001..R120, D0001..D3000) and stores money in integer paise.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runSeed(db: PgDatabase<any, any, any>, datasetDir: string): Promise<SeedSummary> {
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  ) as RawDish[];

  const restaurantRows = restaurantsRaw.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  for (let i = 0; i < restaurantRows.length; i += 50) {
    const chunk = restaurantRows.slice(i, i + 50);
    await db
      .insert(schema.restaurants)
      .values(chunk)
      .onConflictDoUpdate({
        target: schema.restaurants.id,
        set: {
          name: sqlExcluded("name"),
          city: sqlExcluded("city"),
          cuisine: sqlExcluded("cuisine"),
          description: sqlExcluded("description"),
          lat: sqlExcluded("lat"),
          lng: sqlExcluded("lng"),
          rating: sqlExcluded("rating"),
          openHours: sqlExcluded("open_hours"),
          isOpen: sqlExcluded("is_open"),
          priceBand: sqlExcluded("price_band"),
        },
      });
  }

  const dishRows = dishesRaw.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: normalizeUserAllergens(d.allergens),
    pricePaise: rupeesToPaise(d.price),
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  for (let i = 0; i < dishRows.length; i += 200) {
    const chunk = dishRows.slice(i, i + 200);
    await db
      .insert(schema.dishes)
      .values(chunk)
      .onConflictDoUpdate({
        target: schema.dishes.id,
        set: {
          restaurantId: sqlExcluded("restaurant_id"),
          name: sqlExcluded("name"),
          vegType: sqlExcluded("veg_type"),
          jainFriendly: sqlExcluded("jain_friendly"),
          spiceLevel: sqlExcluded("spice_level"),
          allergens: sqlExcluded("allergens"),
          pricePaise: sqlExcluded("price_paise"),
          prepMinutes: sqlExcluded("prep_minutes"),
          rating: sqlExcluded("rating"),
        },
      });
  }

  for (const account of DEMO_ACCOUNTS) {
    const coords = CITY_CENTROIDS[account.city as City];
    const passwordHash = await argon2.hash(account.password, {
      type: argon2.argon2id,
    });
    await db
      .insert(schema.users)
      .values({
        email: account.email.toLowerCase(),
        passwordHash,
        name: account.name,
        role: "user",
        address: account.address,
        city: account.city,
        lat: coords.lat,
        lng: coords.lng,
        diet: account.diet as Diet,
        allergens: normalizeUserAllergens(account.allergens),
        defaultBudgetPaise: account.defaultBudgetPaise,
      })
      .onConflictDoNothing({ target: schema.users.email });
  }

  return {
    restaurantsSeeded: restaurantRows.length,
    dishesSeeded: dishRows.length,
    demoUsersSeeded: DEMO_ACCOUNTS.length,
  };
}

function sqlExcluded(column: string) {
  return sql.raw(`excluded."${column}"`);
}
