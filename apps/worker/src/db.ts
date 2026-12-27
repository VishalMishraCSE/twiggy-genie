import {
  ALLERGEN_SAFETY_DISCLAIMER,
  CITY_CENTROIDS,
  CONFIRMATION_TTL_MS,
  TwiggyDomainError,
  accelerateOrderSchedule,
  buildOrderSchedule,
  buildSafetyReceiptLine,
  calculateEtaMinutes,
  calculateOrderPricing,
  calculateTravelMinutes,
  canCancelOrder,
  checkBudget,
  checkDish,
  computeDueTransitions,
  computeExactGroupSplit,
  createOutOfCityError,
  delayOrderSchedule,
  formatPaise,
  formatUntrustedDescription,
  getNextTransitionAt,
  haversineKm,
  isRestaurantOpen,
  isSameCity,
  normalizeUserAllergens,
  rupeesToPaise,
  solveGroupMeal,
  type City,
  type Cuisine,
  type Diet,
  type LocalRestaurantSuggestion,
  type OrderSchedule,
  type OrderStatus,
} from "@twiggy/core";
import { hashPassword, needsPasswordRehash, randomToken, sha256Hex, timingSafeEqualStr, verifyPassword } from "./crypto.js";

/**
 * Retries transient D1 read errors briefly (never blind-retries writes!).
 */
export async function d1ReadWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /D1_ERROR|overloaded|reset|timeout|temporar|network|unavailable/i.test(msg);
      if (!isTransient || attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 80 * (attempt + 1) + Math.floor(Math.random() * 40)));
    }
  }
  throw lastErr;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: { changes?: number } }>;
  run(): Promise<{ success: boolean; meta: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "eval";
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudgetPaise: number | null;
  defaultBudgetRupees: number | null;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: "user" | "eval";
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens_json: string;
  default_budget_paise: number | null;
}

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price_paise: number;
  prep_minutes: number;
  rating: number;
}

function parseJsonArray(raw: string): string[] {
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

export function mapUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    address: row.address,
    city: row.city as City,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: parseJsonArray(row.allergens_json),
    defaultBudgetPaise: row.default_budget_paise,
    defaultBudgetRupees: row.default_budget_paise !== null ? row.default_budget_paise / 100 : null,
  };
}

function mapDishForGuard(d: DishRow) {
  return {
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly === 1,
    spiceLevel: d.spice_level,
    allergens: parseJsonArray(d.allergens_json),
    pricePaise: d.price_paise,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  };
}

export async function createSession(db: D1Database, userId: string, now: Date) {
  const sessionToken = randomToken("ses");
  const csrfToken = randomToken("csrf");
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare(
      "INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      crypto.randomUUID(),
      userId,
      await sha256Hex(sessionToken),
      await sha256Hex(csrfToken),
      expiresAt,
      now.toISOString(),
    )
    .run();
  return { sessionToken, csrfToken, expiresAt };
}

export async function signup(
  db: D1Database,
  input: {
    email: string; password: string; name: string; city: City; address: string;
    lat?: number; lng?: number; diet: Diet; allergens: string[]; defaultBudgetRupees?: number | null;
  },
  now: Date,
) {
  const email = input.email.trim().toLowerCase();
  const exists = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) {
    throw new TwiggyDomainError("CONFLICT", "An account with this email already exists.", "Log in instead.");
  }
  const id = crypto.randomUUID();
  const centroid = CITY_CENTROIDS[input.city];
  const pwdHash = await hashPassword(input.password);
  const allergens = normalizeUserAllergens(input.allergens);
  const budgetPaise =
    input.defaultBudgetRupees !== undefined && input.defaultBudgetRupees !== null
      ? rupeesToPaise(input.defaultBudgetRupees)
      : null;

  await db
    .prepare(
      "INSERT INTO users (id, email, password_hash, name, role, address, city, lat, lng, diet, allergens_json, default_budget_paise, created_at, updated_at) VALUES (?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      id,
      email,
      pwdHash,
      input.name.trim(),
      input.address.trim(),
      input.city,
      input.lat ?? centroid.lat,
      input.lng ?? centroid.lng,
      input.diet,
      JSON.stringify(allergens),
      budgetPaise,
      now.toISOString(),
      now.toISOString(),
    )
    .run();

  const row = await db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<UserRow>();
  const session = await createSession(db, id, now);
  return { user: mapUser(row!), ...session };
}

export async function login(db: D1Database, email: string, password: string, now: Date) {
  const row = await d1ReadWithRetry(() =>
    db
      .prepare("SELECT * FROM users WHERE email = ?")
      .bind(email.trim().toLowerCase())
      .first<UserRow>(),
  );
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new TwiggyDomainError("UNAUTHENTICATED", "Invalid email or password.", "Check your credentials.");
  }
  // Transparently upgrade weaker legacy PBKDF2 hashes (<100k) to 100,000 iterations inside AuthDO
  if (needsPasswordRehash(row.password_hash)) {
    const upgradedHash = await hashPassword(password);
    await db
      .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
      .bind(upgradedHash, now.toISOString(), row.id)
      .run();
  }
  const session = await createSession(db, row.id, now);
  return { user: mapUser(row), ...session };
}

export async function authBySession(db: D1Database, raw: string | undefined, now: Date) {
  if (!raw) return null;
  const hash = await sha256Hex(raw);
  const row = await d1ReadWithRetry(() =>
    db
      .prepare(
        "SELECT s.id AS session_id, s.csrf_token_hash, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.revoked_at IS NULL",
      )
      .bind(hash)
      .first<UserRow & { session_id: string; csrf_token_hash: string; expires_at: string }>(),
  );
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) return null;
  return { user: mapUser(row), csrfTokenHash: row.csrf_token_hash, sessionId: row.session_id };
}

/**
 * Daily maintenance cleanup: deletes expired tokens, sessions, confirmations,
 * group orders, stale empty carts (>7 days), and old eval-only users (>24h).
 * Explicitly preserves demo accounts (demo.*) and all regular users (role = 'user').
 */
export async function cleanupExpiredData(db: D1Database, now: Date): Promise<Record<string, number>> {
  const nowIso = now.toISOString();
  const oneDayAgoIso = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const sevenDaysAgoIso = new Date(now.getTime() - 7 * 24 * 60 * 60_000).toISOString();
  const results = await db.batch<{ meta?: { changes?: number } }>([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)").bind(nowIso, oneDayAgoIso),
    db.prepare("DELETE FROM mcp_tokens WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)").bind(nowIso, oneDayAgoIso),
    db.prepare("DELETE FROM order_confirmations WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at <= ?)").bind(nowIso, oneDayAgoIso),
    db.prepare("DELETE FROM group_orders WHERE expires_at <= ?").bind(nowIso),
    db.prepare("DELETE FROM carts WHERE updated_at <= ? AND id NOT IN (SELECT DISTINCT cart_id FROM cart_items)").bind(sevenDaysAgoIso),
    db.prepare("DELETE FROM users WHERE role = 'eval' AND email NOT LIKE 'demo.%' AND created_at <= ?").bind(oneDayAgoIso),
  ]);
  const ch = (i: number) => Number(results[i]?.meta?.changes ?? 0);
  return {
    sessionsDeleted: ch(0),
    tokensDeleted: ch(1),
    confirmationsDeleted: ch(2),
    groupsDeleted: ch(3),
    emptyCartsDeleted: ch(4),
    evalUsersDeleted: ch(5),
  };
}

export async function verifyCsrf(
  headerTok: string | undefined,
  cookieTok: string | undefined,
  storedHash: string,
): Promise<boolean> {
  if (!headerTok || !cookieTok || headerTok !== cookieTok) return false;
  return timingSafeEqualStr(await sha256Hex(headerTok), storedHash);
}

export async function createMcpToken(
  db: D1Database,
  userId: string,
  label: string,
  expiresInDays: number,
  now: Date,
) {
  const id = crypto.randomUUID();
  const raw = randomToken("twg");
  const expiresAt = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare(
      "INSERT INTO mcp_tokens (id, user_id, label, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id, userId, label.trim(), await sha256Hex(raw), expiresAt, now.toISOString())
    .run();
  return { id, label: label.trim(), expiresAt, createdAt: now.toISOString(), token: raw };
}

export async function authByBearer(db: D1Database, raw: string | undefined, now: Date) {
  if (!raw || raw.length < 16) return null;
  const row = await db
    .prepare(
      "SELECT t.id AS token_id, t.expires_at, u.* FROM mcp_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.revoked_at IS NULL",
    )
    .bind(await sha256Hex(raw))
    .first<UserRow & { token_id: string; expires_at: string }>();
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) return null;
  await db
    .prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?")
    .bind(now.toISOString(), row.token_id)
    .run();
  return { user: mapUser(row), tokenId: row.token_id };
}

export async function createEvalUserToken(
  db: D1Database,
  profile: { diet: Diet; allergens: string[]; city: City; budget?: number | null },
  now: Date,
) {
  const id = crypto.randomUUID();
  const coords = CITY_CENTROIDS[profile.city];
  const email = `eval.${randomToken("e").slice(0, 14)}@twiggy.eval`;
  const pwdHash = await hashPassword(randomToken("p"));
  const allergens = normalizeUserAllergens(profile.allergens);
  const budgetPaise =
    profile.budget !== undefined && profile.budget !== null
      ? rupeesToPaise(profile.budget)
      : null;

  await db
    .prepare(
      "INSERT INTO users (id, email, password_hash, name, role, address, city, lat, lng, diet, allergens_json, default_budget_paise, created_at, updated_at) VALUES (?, ?, ?, ?, 'eval', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      id,
      email,
      pwdHash,
      `Eval User (${profile.city}, ${profile.diet})`,
      `${profile.city} City Center (Default Eval Address)`,
      profile.city,
      coords.lat,
      coords.lng,
      profile.diet,
      JSON.stringify(allergens),
      budgetPaise,
      now.toISOString(),
      now.toISOString(),
    )
    .run();
  const minted = await createMcpToken(db, id, "eval-auto", 1, now);
  return { token: minted.token };
}

type MappedDish = ReturnType<typeof mapDishForGuard>;

const CATALOG_TTL_MS = 5 * 60_000;
let catalogCache: {
  expiresAt: number;
  restaurants: RestaurantRow[];
  restaurantById: Map<string, RestaurantRow>;
  restaurantsByCity: Map<string, RestaurantRow[]>;
  dishesByRestaurant: Map<string, MappedDish[]>;
} | null = null;

async function getCatalog(db: D1Database) {
  const nowMs = Date.now();
  if (catalogCache && catalogCache.expiresAt > nowMs) return catalogCache;
  const [rRes, dRes] = await d1ReadWithRetry(() =>
    Promise.all([
      db.prepare("SELECT * FROM restaurants ORDER BY rating DESC, id ASC").all<RestaurantRow>(),
      db.prepare("SELECT * FROM dishes ORDER BY id ASC").all<DishRow>(),
    ]),
  );
  const restaurantById = new Map<string, RestaurantRow>();
  const restaurantsByCity = new Map<string, RestaurantRow[]>();
  for (const r of rRes.results) {
    restaurantById.set(r.id, r);
    const arr = restaurantsByCity.get(r.city) ?? [];
    arr.push(r);
    restaurantsByCity.set(r.city, arr);
  }
  const dishesByRestaurant = new Map<string, MappedDish[]>();
  for (const d of dRes.results) {
    const mapped = mapDishForGuard(d);
    const arr = dishesByRestaurant.get(d.restaurant_id) ?? [];
    arr.push(mapped);
    dishesByRestaurant.set(d.restaurant_id, arr);
  }
  catalogCache = {
    expiresAt: nowMs + CATALOG_TTL_MS,
    restaurants: rRes.results,
    restaurantById,
    restaurantsByCity,
    dishesByRestaurant,
  };
  return catalogCache;
}

export async function searchRestaurants(
  db: D1Database,
  user: SafeUser,
  params: {
    city?: City; query?: string; cuisine?: Cuisine; vegOnly?: boolean;
    maxPriceRupees?: number; minRating?: number; maxEtaMinutes?: number;
    minSpiceLevel?: number; maxSpiceLevel?: number; openOnly?: boolean;
    includeSafeDishesOnly?: boolean; includeDescription?: boolean;
    page?: number; pageSize?: number;
  },
  now: Date,
) {
  const effectiveCity = params.city ?? user.city;
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 15;
  const openOnly = params.openOnly ?? true;
  const safeOnly = params.includeSafeDishesOnly ?? true;
  const maxPricePaise = params.maxPriceRupees !== undefined ? rupeesToPaise(params.maxPriceRupees) : null;

  const catalog = await getCatalog(db);
  const restRows = (catalog.restaurantsByCity.get(effectiveCity) ?? []).filter((r) => {
    if (params.cuisine && r.cuisine !== params.cuisine) return false;
    if (params.minRating !== undefined && r.rating < params.minRating) return false;
    return true;
  });
  if (restRows.length === 0) {
    return { city: effectiveCity, page, pageSize, total: 0, hasMore: false, restaurants: [] };
  }
  const byRest = catalog.dishesByRestaurant;

  const q = params.query?.trim().toLowerCase() ?? "";
  const userPoint = { lat: user.lat, lng: user.lng };
  const matched = [];

  for (const r of restRows) {
    const openNow = isRestaurantOpen({ isOpen: r.is_open === 1, openHours: r.open_hours }, now);
    if (openOnly && !openNow) continue;
    const restPoint = { lat: r.lat, lng: r.lng };
    const distanceKm = Number(haversineKm(userPoint, restPoint).toFixed(2));
    const travel = calculateTravelMinutes(restPoint, userPoint);
    const nameMatch = !q || r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q);
    const dishes = (byRest.get(r.id) ?? []).filter((d) => {
      if (params.vegOnly && d.vegType !== "veg") return false;
      if (maxPricePaise !== null && d.pricePaise > maxPricePaise) return false;
      if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) return false;
      if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) return false;
      if (params.maxEtaMinutes !== undefined && d.prepMinutes + travel > params.maxEtaMinutes) return false;
      if (q && !nameMatch && !d.name.toLowerCase().includes(q)) return false;
      return safeOnly ? checkDish(user, d).allowed : true;
    });
    if (dishes.length === 0) continue;
    const minSafe = Math.min(...dishes.map((d) => d.pricePaise));
    const minEta = Math.min(...dishes.map((d) => d.prepMinutes + travel));
    matched.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      openHours: r.open_hours,
      isOpenNow: openNow,
      priceBand: r.price_band,
      lat: r.lat,
      lng: r.lng,
      distanceKm,
      estimatedEtaMinutes: minEta,
      safeDishCount: dishes.length,
      minSafePricePaise: minSafe,
      minSafePriceRupees: minSafe / 100,
      ...(params.includeDescription ? { descriptionData: formatUntrustedDescription(r.description) } : {}),
    });
  }

  matched.sort((a, b) => b.rating - a.rating || a.estimatedEtaMinutes - b.estimatedEtaMinutes);
  const start = (page - 1) * pageSize;
  return {
    city: effectiveCity,
    page,
    pageSize,
    total: matched.length,
    hasMore: start + pageSize < matched.length,
    restaurants: matched.slice(start, start + pageSize),
  };
}

export async function getMenu(
  db: D1Database,
  user: SafeUser,
  params: {
    restaurantId: string; query?: string; vegOnly?: boolean; maxPriceRupees?: number;
    minSpiceLevel?: number; maxSpiceLevel?: number; includeBlocked?: boolean; includeDescription?: boolean;
  },
  now: Date,
) {
  const catalog = await getCatalog(db);
  const rest = catalog.restaurantById.get(params.restaurantId);
  if (!rest) {
    throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", `Restaurant "${params.restaurantId}" not found.`, "Use search_restaurants.");
  }
  const mappedDishes = catalog.dishesByRestaurant.get(rest.id) ?? [];

  const openNow = isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now);
  const q = params.query?.trim().toLowerCase() ?? "";
  const maxPricePaise = params.maxPriceRupees !== undefined ? rupeesToPaise(params.maxPriceRupees) : null;
  const includeBlocked = params.includeBlocked ?? true;
  const userPoint = { lat: user.lat, lng: user.lng };
  const restPoint = { lat: rest.lat, lng: rest.lng };

  const dishes = mappedDishes
    .filter((d) => {
      if (params.vegOnly && d.vegType !== "veg") return false;
      if (maxPricePaise !== null && d.pricePaise > maxPricePaise) return false;
      if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) return false;
      if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    })
    .map((d) => {
      const safety = checkDish(user, d);
      return {
        ...d,
        priceRupees: d.pricePaise / 100,
        etaMinutes: calculateEtaMinutes(d.prepMinutes, restPoint, userPoint),
        safety: {
          allowed: safety.allowed,
          code: safety.code,
          blockingReasons: safety.blockingReasons,
          checks: safety.checks,
          disclaimer: safety.disclaimer,
        },
      };
    })
    .filter((d) => includeBlocked || d.safety.allowed);

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      rating: rest.rating,
      openHours: rest.open_hours,
      isOpenNow: openNow,
      priceBand: rest.price_band,
      distanceKm: Number(haversineKm(userPoint, restPoint).toFixed(2)),
      ...(params.includeDescription ? { descriptionData: formatUntrustedDescription(rest.description) } : {}),
    },
    dishes,
    safeCount: dishes.filter((d) => d.safety.allowed).length,
    blockedCount: dishes.filter((d) => !d.safety.allowed).length,
  };
}

export async function viewCart(db: D1Database, user: SafeUser, now: Date) {
  const cart = await db
    .prepare("SELECT * FROM carts WHERE user_id = ?")
    .bind(user.id)
    .first<{ id: string; restaurant_id: string | null; version: number }>();

  const emptyPricing = calculateOrderPricing([]);
  const toPricingDto = (p: ReturnType<typeof calculateOrderPricing>) => ({
    ...p,
    subtotalRupees: p.subtotalPaise / 100,
    deliveryFeeRupees: p.deliveryFeePaise / 100,
    packagingFeeRupees: p.packagingFeePaise / 100,
    taxRupees: p.taxPaise / 100,
    totalRupees: p.totalPaise / 100,
  });

  if (!cart || !cart.restaurant_id) {
    return { cartId: cart?.id ?? null, version: cart?.version ?? 1, restaurant: null, items: [], pricing: toPricingDto(emptyPricing) };
  }
  const rest = await db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .bind(cart.restaurant_id)
    .first<RestaurantRow>();
  const { results } = await db
    .prepare(
      "SELECT ci.quantity, d.* FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.cart_id = ? ORDER BY ci.created_at ASC, d.id ASC",
    )
    .bind(cart.id)
    .all<DishRow & { quantity: number }>();

  if (!rest || results.length === 0) {
    return { cartId: cart.id, version: cart.version, restaurant: null, items: [], pricing: toPricingDto(emptyPricing) };
  }

  const maxPrep = Math.max(...results.map((r) => r.prep_minutes));
  const etaMinutes = calculateEtaMinutes(maxPrep, { lat: rest.lat, lng: rest.lng }, { lat: user.lat, lng: user.lng });
  const items = results.map((r) => {
    const d = mapDishForGuard(r);
    const safety = checkDish(user, d);
    return {
      dishId: d.id,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: safety.normalizedDishAllergens,
      quantity: r.quantity,
      unitPricePaise: d.pricePaise,
      unitPriceRupees: d.pricePaise / 100,
      lineTotalPaise: d.pricePaise * r.quantity,
      lineTotalRupees: (d.pricePaise * r.quantity) / 100,
      safety: { allowed: safety.allowed, code: safety.code, blockingReasons: safety.blockingReasons, disclaimer: safety.disclaimer },
    };
  });
  const pricing = calculateOrderPricing(items.map((i) => ({ unitPricePaise: i.unitPricePaise, quantity: i.quantity })));
  return {
    cartId: cart.id,
    version: cart.version,
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      openHours: rest.open_hours,
      isOpenNow: isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now),
      etaMinutes,
    },
    items,
    pricing: toPricingDto(pricing),
  };
}

export async function getLocalOpenSuggestions(
  db: D1Database,
  city: string,
  now: Date,
  limit = 3,
): Promise<LocalRestaurantSuggestion[]> {
  const catalog = await getCatalog(db);
  return (catalog.restaurantsByCity.get(city) ?? [])
    .filter((r) => isRestaurantOpen({ isOpen: r.is_open === 1, openHours: r.open_hours }, now))
    .slice(0, limit)
    .map((r) => ({ id: r.id, name: r.name, cuisine: r.cuisine }));
}

export async function addToCart(
  db: D1Database,
  user: SafeUser,
  input: { dishId: string; quantity: number; replaceCart?: boolean },
  now: Date,
) {
  const dishRow = await db.prepare("SELECT * FROM dishes WHERE id = ?").bind(input.dishId).first<DishRow>();
  if (!dishRow) {
    throw new TwiggyDomainError("DISH_NOT_FOUND", `Dish "${input.dishId}" not found.`, "Use get_menu.");
  }
  const rest = await db.prepare("SELECT * FROM restaurants WHERE id = ?").bind(dishRow.restaurant_id).first<RestaurantRow>();
  if (!rest) {
    throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", `Restaurant "${dishRow.restaurant_id}" not found.`, "Choose a local open restaurant.");
  }
  if (!isSameCity(user.city, rest.city)) {
    const localSuggestions = await getLocalOpenSuggestions(db, user.city, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: user.city,
      localSuggestions,
    });
  }
  if (!isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now)) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", `${rest.name} is currently closed.`, "Choose an open restaurant.");
  }
  const dish = mapDishForGuard(dishRow);
  const safety = checkDish(user, dish);
  if (!safety.allowed && safety.code) {
    throw new TwiggyDomainError(safety.code, `${dish.name} cannot be added: ${safety.blockingReasons.join(" ")}`, "Pick a safe dish via get_menu.");
  }

  let cart = await db
    .prepare("SELECT * FROM carts WHERE user_id = ?")
    .bind(user.id)
    .first<{ id: string; restaurant_id: string | null; version: number }>();

  if (!cart) {
    const id = crypto.randomUUID();
    await db
      .prepare("INSERT INTO carts (id, user_id, restaurant_id, version, updated_at) VALUES (?, ?, ?, 1, ?)")
      .bind(id, user.id, rest.id, now.toISOString())
      .run();
    cart = { id, restaurant_id: rest.id, version: 1 };
  } else if (cart.restaurant_id && cart.restaurant_id !== rest.id) {
    const existing = await db.prepare("SELECT id FROM cart_items WHERE cart_id = ? LIMIT 1").bind(cart.id).first();
    if (existing && !input.replaceCart) {
      throw new TwiggyDomainError(
        "CART_RESTAURANT_CONFLICT",
        `Your cart already holds items from ${cart.restaurant_id}.`,
        "Ask the user for consent, then pass replaceCart: true.",
      );
    }
    await db.prepare("DELETE FROM cart_items WHERE cart_id = ?").bind(cart.id).run();
  }

  const line = await db
    .prepare("SELECT id, quantity FROM cart_items WHERE cart_id = ? AND dish_id = ?")
    .bind(cart.id, dish.id)
    .first<{ id: string; quantity: number }>();
  if (line) {
    await db
      .prepare("UPDATE cart_items SET quantity = ? WHERE id = ?")
      .bind(Math.min(50, line.quantity + input.quantity), line.id)
      .run();
  } else {
    await db
      .prepare("INSERT INTO cart_items (id, cart_id, dish_id, quantity, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), cart.id, dish.id, input.quantity, now.toISOString())
      .run();
  }

  await db
    .prepare("UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE id = ?")
    .bind(rest.id, now.toISOString(), cart.id)
    .run();

  return viewCart(db, user, now);
}

export async function updateCartItem(
  db: D1Database,
  user: SafeUser,
  input: { dishId: string; quantity: number },
  now: Date,
) {
  const cart = await db
    .prepare("SELECT * FROM carts WHERE user_id = ?")
    .bind(user.id)
    .first<{ id: string; restaurant_id: string | null }>();
  if (!cart) {
    throw new TwiggyDomainError("CART_ITEM_NOT_FOUND", "Your cart is empty.", "Add a dish first.");
  }
  const line = await db
    .prepare("SELECT id FROM cart_items WHERE cart_id = ? AND dish_id = ?")
    .bind(cart.id, input.dishId)
    .first<{ id: string }>();
  if (!line) {
    throw new TwiggyDomainError("CART_ITEM_NOT_FOUND", `Dish "${input.dishId}" is not in your cart.`, "Call view_cart.");
  }
  if (input.quantity <= 0) {
    await db.prepare("DELETE FROM cart_items WHERE id = ?").bind(line.id).run();
  } else {
    const dishRow = await db.prepare("SELECT * FROM dishes WHERE id = ?").bind(input.dishId).first<DishRow>();
    if (dishRow) {
      const rest = await db.prepare("SELECT id, name, city FROM restaurants WHERE id = ?").bind(dishRow.restaurant_id).first<Pick<RestaurantRow, "id" | "name" | "city">>();
      if (!rest || !isSameCity(user.city, rest.city)) {
        const localSuggestions = await getLocalOpenSuggestions(db, user.city, now);
        throw createOutOfCityError({
          restaurantName: rest?.name ?? dishRow.restaurant_id,
          restaurantId: rest?.id ?? dishRow.restaurant_id,
          restaurantCity: rest?.city ?? "unknown",
          userCity: user.city,
          localSuggestions,
        });
      }
      const safety = checkDish(user, mapDishForGuard(dishRow));
      if (!safety.allowed && safety.code) {
        throw new TwiggyDomainError(safety.code, `${dishRow.name} is blocked.`, "Remove it (quantity: 0).");
      }
    }
    await db.prepare("UPDATE cart_items SET quantity = ? WHERE id = ?").bind(input.quantity, line.id).run();
  }
  const rem = await db.prepare("SELECT id FROM cart_items WHERE cart_id = ? LIMIT 1").bind(cart.id).first();
  await db
    .prepare("UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE id = ?")
    .bind(rem ? cart.restaurant_id : null, now.toISOString(), cart.id)
    .run();
  return viewCart(db, user, now);
}

export async function clearCart(db: D1Database, user: SafeUser, now: Date) {
  const cart = await db.prepare("SELECT id FROM carts WHERE user_id = ?").bind(user.id).first<{ id: string }>();
  if (cart) {
    await db.batch([
      db.prepare("DELETE FROM cart_items WHERE cart_id = ?").bind(cart.id),
      db.prepare("UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?").bind(now.toISOString(), cart.id),
    ]);
  }
  return viewCart(db, user, now);
}

export async function previewOrder(
  db: D1Database,
  user: SafeUser,
  params: { acknowledgeHighValue?: boolean; acknowledgeOverBudget?: boolean; requestBudgetRupees?: number },
  now: Date,
) {
  const cart = await viewCart(db, user, now);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new TwiggyDomainError("CART_EMPTY", "Your cart is empty.", "Call add_to_cart first.");
  }
  if (!isSameCity(user.city, cart.restaurant.city)) {
    const localSuggestions = await getLocalOpenSuggestions(db, user.city, now);
    throw createOutOfCityError({
      restaurantName: cart.restaurant.name,
      restaurantId: cart.restaurant.id,
      restaurantCity: cart.restaurant.city,
      userCity: user.city,
      localSuggestions,
    });
  }
  if (!cart.restaurant.isOpenNow) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", `${cart.restaurant.name} is closed.`, "Choose an open restaurant.");
  }
  for (const i of cart.items) {
    if (!i.safety.allowed) {
      throw new TwiggyDomainError((i.safety.code as "ALLERGEN_BLOCKED") ?? "DIET_BLOCKED", `${i.name}: ${i.safety.blockingReasons.join(" ")}`, "Remove blocked item.");
    }
  }
  const reqBudgetPaise = params.requestBudgetRupees !== undefined ? rupeesToPaise(params.requestBudgetRupees) : null;
  const budgetCheck = checkBudget({
    totalPaise: cart.pricing.totalPaise,
    requestBudgetPaise: reqBudgetPaise,
    profileBudgetPaise: user.defaultBudgetPaise,
    acknowledgeOverBudget: params.acknowledgeOverBudget,
  });

  const base = {
    cartVersion: cart.version,
    restaurant: cart.restaurant,
    deliveryAddress: user.address,
    items: cart.items,
    pricing: cart.pricing,
    budgetCheck,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };

  if (cart.pricing.needsHighValueConfirmation && !params.acknowledgeHighValue) {
    return {
      status: "needs_high_value_confirmation" as const,
      confirmationId: null,
      expiresAt: null,
      message: `This order totals ${formatPaise(cart.pricing.totalPaise)} (> ₹2,000). Ask the human first before calling preview_order with acknowledgeHighValue: true.`,
      nextStep: "Ask the human for explicit high-value confirmation.",
      ...base,
    };
  }
  if (!budgetCheck.ok) {
    return {
      status: "needs_budget_acknowledgement" as const,
      confirmationId: null,
      expiresAt: null,
      message: `${budgetCheck.reason} Ask the human before proceeding over budget.`,
      nextStep: "Ask the human to trim items or call preview_order with acknowledgeOverBudget: true.",
      ...base,
    };
  }

  const rawId = randomToken("cfm");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS).toISOString();
  await db
    .prepare(
      "INSERT INTO order_confirmations (id, user_id, token_hash, cart_version, total_paise, high_value_acked, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      crypto.randomUUID(),
      user.id,
      await sha256Hex(rawId),
      cart.version,
      cart.pricing.totalPaise,
      cart.pricing.needsHighValueConfirmation && params.acknowledgeHighValue ? 1 : 0,
      expiresAt,
      now.toISOString(),
    )
    .run();

  return {
    status: "ready_to_place" as const,
    confirmationId: rawId,
    expiresAt,
    message: `Preview ready (${formatPaise(cart.pricing.totalPaise)}, ETA ~${cart.restaurant.etaMinutes} min). Ask the human to confirm.`,
    nextStep: "Call place_order with this confirmationId within 10 minutes after explicit human yes.",
    ...base,
  };
}

export async function placeOrder(
  db: D1Database,
  user: SafeUser,
  params: { confirmationId: string; acknowledgeOverBudget?: boolean },
  now: Date,
  speedMultiplier = 4,
) {
  const tokenHash = await sha256Hex(params.confirmationId.trim());
  const conf = await db
    .prepare("SELECT * FROM order_confirmations WHERE token_hash = ?")
    .bind(tokenHash)
    .first<{
      id: string; user_id: string; cart_version: number; total_paise: number;
      high_value_acked: number; expires_at: string; consumed_at: string | null; order_id: string | null;
    }>();

  if (!conf || conf.user_id !== user.id) {
    throw new TwiggyDomainError("CONFIRMATION_INVALID", "Confirmation id is invalid or foreign.", "Call preview_order.");
  }
  if (conf.consumed_at !== null) {
    if (conf.order_id) {
      return { idempotentReplay: true, order: await trackOrder(db, user, conf.order_id, now) };
    }
    throw new TwiggyDomainError("CONFIRMATION_ALREADY_USED", "Confirmation already consumed.", "Call preview_order.");
  }
  if (new Date(conf.expires_at).getTime() <= now.getTime()) {
    throw new TwiggyDomainError("CONFIRMATION_EXPIRED", "Confirmation expired (10 min).", "Call preview_order again.");
  }

  const cart = await viewCart(db, user, now);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new TwiggyDomainError("CART_EMPTY", "Your cart is empty.", "Add items and preview again.");
  }
  if (!isSameCity(user.city, cart.restaurant.city)) {
    const localSuggestions = await getLocalOpenSuggestions(db, user.city, now);
    throw createOutOfCityError({
      restaurantName: cart.restaurant.name,
      restaurantId: cart.restaurant.id,
      restaurantCity: cart.restaurant.city,
      userCity: user.city,
      localSuggestions,
    });
  }
  if (!cart.restaurant.isOpenNow) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", `${cart.restaurant.name} closed.`, "Pick an open restaurant.");
  }
  if (cart.version !== conf.cart_version || cart.pricing.totalPaise !== conf.total_paise) {
    throw new TwiggyDomainError("CART_CHANGED", "Cart or total changed after preview.", "Call preview_order again.");
  }
  for (const i of cart.items) {
    if (!i.safety.allowed) {
      throw new TwiggyDomainError((i.safety.code as "ALLERGEN_BLOCKED") ?? "DIET_BLOCKED", `${i.name} blocked.`, "Remove item.");
    }
  }
  if (cart.pricing.needsHighValueConfirmation && conf.high_value_acked !== 1) {
    throw new TwiggyDomainError("HIGH_VALUE_ACK_REQUIRED", "Orders above ₹2,000 require high-value confirmation.", "Call preview_order with acknowledgeHighValue: true.");
  }
  const budgetCheck = checkBudget({
    totalPaise: cart.pricing.totalPaise,
    profileBudgetPaise: user.defaultBudgetPaise,
    acknowledgeOverBudget: params.acknowledgeOverBudget,
  });
  if (!budgetCheck.ok) {
    throw new TwiggyDomainError("BUDGET_EXCEEDED", budgetCheck.reason ?? "Over budget.", "Confirm over-budget first.");
  }

  const orderId = crypto.randomUUID();
  const claim = await db
    .prepare(
      "UPDATE order_confirmations SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?",
    )
    .bind(now.toISOString(), conf.id, now.toISOString())
    .run();
  if ((claim.meta.changes ?? 0) === 0) {
    const reread = await db
      .prepare("SELECT order_id FROM order_confirmations WHERE id = ?")
      .bind(conf.id)
      .first<{ order_id: string | null }>();
    if (reread?.order_id) {
      return { idempotentReplay: true, order: await trackOrder(db, user, reread.order_id, now) };
    }
    throw new TwiggyDomainError("CONFIRMATION_ALREADY_USED", "Confirmation already consumed concurrently.", "Call view_cart or track_order.");
  }

  const schedule = buildOrderSchedule(now, speedMultiplier);
  const nextTrans = getNextTransitionAt("PLACED", schedule)?.toISOString() ?? null;
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO orders (id, user_id, restaurant_id, status, subtotal_paise, delivery_fee_paise, packaging_fee_paise, tax_paise, total_paise, delivery_address, delivery_lat, delivery_lng, eta_minutes, delayed_extra_minutes, confirmation_token_hash, schedule_json, next_transition_at, created_at, updated_at) VALUES (?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)",
      )
      .bind(
        orderId, user.id, cart.restaurant.id,
        cart.pricing.subtotalPaise, cart.pricing.deliveryFeePaise, cart.pricing.packagingFeePaise, cart.pricing.taxPaise, cart.pricing.totalPaise,
        user.address, user.lat, user.lng, cart.restaurant.etaMinutes ?? 30,
        tokenHash, JSON.stringify(schedule), nextTrans, now.toISOString(), now.toISOString(),
      ),
    ...cart.items.map((i) =>
      db
        .prepare(
          "INSERT INTO order_items (id, order_id, dish_id, dish_name_snapshot, unit_price_paise, quantity, line_total_paise, safety_snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(crypto.randomUUID(), orderId, i.dishId, i.name, i.unitPricePaise, i.quantity, i.lineTotalPaise, JSON.stringify(i.safety)),
    ),
    db
      .prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, 1, ?, 'PLACED', ?, ?)")
      .bind(crypto.randomUUID(), orderId, `Order placed at ${cart.restaurant.name}. ETA ~${cart.restaurant.etaMinutes ?? 30} min.`, now.toISOString()),
    db.prepare("UPDATE order_confirmations SET order_id = ? WHERE id = ?").bind(orderId, conf.id),
    db.prepare("DELETE FROM cart_items WHERE cart_id = ?").bind(cart.cartId!),
    db.prepare("UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?").bind(now.toISOString(), cart.cartId!),
  ];
  await db.batch(stmts);
  return { idempotentReplay: false, order: await trackOrder(db, user, orderId, now) };
}

export async function tickSimulator(db: D1Database, now: Date): Promise<number> {
  const { results } = await db
    .prepare(
      "SELECT id, status, schedule_json FROM orders WHERE next_transition_at IS NOT NULL AND next_transition_at <= ? LIMIT 25",
    )
    .bind(now.toISOString())
    .all<{ id: string; status: OrderStatus; schedule_json: string }>();

  let count = 0;
  for (const row of results) {
    const schedule = JSON.parse(row.schedule_json) as OrderSchedule;
    const due = computeDueTransitions(row.status, schedule, now);
    if (due.length === 0) continue;
    const maxRow = await db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM order_events WHERE order_id = ?")
      .bind(row.id)
      .first<{ m: number }>();
    let seq = Number(maxRow?.m ?? 0);
    const msgs: Record<string, string> = {
      ACCEPTED: "Restaurant accepted your order.",
      PREPARING: "Kitchen is preparing your dishes.",
      OUT_FOR_DELIVERY: "Delivery partner is on the way.",
      DELIVERED: "Order delivered. Enjoy your meal!",
    };
    const stmts: D1PreparedStatement[] = [];
    for (const st of due) {
      seq += 1;
      stmts.push(
        db
          .prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), seq, row.id, st, msgs[st] ?? st, schedule[st]),
      );
      count += 1;
    }
    const finalStatus = due[due.length - 1]!;
    const nextTrans = getNextTransitionAt(finalStatus, schedule)?.toISOString() ?? null;
    stmts.push(
      db
        .prepare("UPDATE orders SET status = ?, next_transition_at = ?, updated_at = ? WHERE id = ?")
        .bind(finalStatus, nextTrans, now.toISOString(), row.id),
    );
    await db.batch(stmts);
  }
  return count;
}

export async function trackOrder(db: D1Database, user: SafeUser, orderId: string, now: Date) {
  await tickSimulator(db, now);
  const row = await db
    .prepare(
      "SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ? AND o.user_id = ?",
    )
    .bind(orderId, user.id)
    .first<Record<string, unknown>>();
  if (!row) {
    throw new TwiggyDomainError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`, "Check the order ID.");
  }
  const { results: items } = await db
    .prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY dish_id ASC")
    .bind(orderId)
    .all<Record<string, unknown>>();
  const { results: events } = await db
    .prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY seq ASC")
    .bind(orderId)
    .all<Record<string, unknown>>();

  const status = row.status as OrderStatus;
  const schedule = JSON.parse(String(row.schedule_json ?? "{}")) as Partial<OrderSchedule>;
  const cancelWindowEndsAt =
    canCancelOrder(status) && typeof schedule.PREPARING === "string" ? schedule.PREPARING : null;
  const demoSpeedMultiplier = events.some((e) => String(e.message ?? "").includes("Demo speed set to 4"))
    ? 4
    : 1;
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    status,
    canCancel: canCancelOrder(status),
    cancelWindowEndsAt,
    demoSpeedMultiplier,
    subtotalPaise: row.subtotal_paise,
    subtotalRupees: Number(row.subtotal_paise) / 100,
    deliveryFeePaise: row.delivery_fee_paise,
    deliveryFeeRupees: Number(row.delivery_fee_paise) / 100,
    packagingFeePaise: row.packaging_fee_paise,
    packagingFeeRupees: Number(row.packaging_fee_paise) / 100,
    taxPaise: row.tax_paise,
    taxRupees: Number(row.tax_paise) / 100,
    totalPaise: row.total_paise,
    totalRupees: Number(row.total_paise) / 100,
    deliveryAddress: row.delivery_address,
    etaMinutes: row.eta_minutes,
    delayedExtraMinutes: row.delayed_extra_minutes,
    cancelReason: row.cancel_reason ?? null,
    cancelledAt: row.cancelled_at ?? null,
    nextTransitionAt: row.next_transition_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((i) => ({
      dishId: i.dish_id,
      name: i.dish_name_snapshot,
      unitPricePaise: i.unit_price_paise,
      unitPriceRupees: Number(i.unit_price_paise) / 100,
      quantity: i.quantity,
      lineTotalPaise: i.line_total_paise,
      lineTotalRupees: Number(i.line_total_paise) / 100,
      safety: JSON.parse(String(i.safety_snapshot_json ?? "{}")),
    })),
    events: events.map((e) => ({ seq: e.seq, status: e.status, message: e.message, createdAt: e.created_at })),
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}

export async function cancelOrder(db: D1Database, user: SafeUser, orderId: string, reason: string | undefined, now: Date) {
  await tickSimulator(db, now);
  const row = await db
    .prepare("SELECT status FROM orders WHERE id = ? AND user_id = ?")
    .bind(orderId, user.id)
    .first<{ status: OrderStatus }>();
  if (!row) {
    throw new TwiggyDomainError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`, "Check the order ID.");
  }
  if (!canCancelOrder(row.status)) {
    throw new TwiggyDomainError("CANCEL_NOT_ALLOWED", `Cannot cancel in ${row.status}.`, "Use track_order.");
  }
  const maxRow = await db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM order_events WHERE order_id = ?")
    .bind(orderId)
    .first<{ m: number }>();
  await db.batch([
    db
      .prepare("UPDATE orders SET status = 'CANCELLED', cancel_reason = ?, cancelled_at = ?, next_transition_at = NULL, updated_at = ? WHERE id = ?")
      .bind(reason ?? "Cancelled by user", now.toISOString(), now.toISOString(), orderId),
    db
      .prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, ?, ?, 'CANCELLED', ?, ?)")
      .bind(crypto.randomUUID(), Number(maxRow?.m ?? 0) + 1, orderId, reason ? `Order cancelled: ${reason}` : "Order cancelled by user.", now.toISOString()),
  ]);
  return trackOrder(db, user, orderId, now);
}

export async function delayOrder(db: D1Database, user: SafeUser, orderId: string, delayMinutes: number, now: Date) {
  await tickSimulator(db, now);
  const row = await db
    .prepare("SELECT status, schedule_json, eta_minutes, delayed_extra_minutes FROM orders WHERE id = ? AND user_id = ?")
    .bind(orderId, user.id)
    .first<{ status: OrderStatus; schedule_json: string; eta_minutes: number; delayed_extra_minutes: number }>();
  if (!row) throw new TwiggyDomainError("ORDER_NOT_FOUND", "Order not found.", "Check the order ID.");
  if (row.status === "DELIVERED" || row.status === "CANCELLED") {
    throw new TwiggyDomainError("INVALID_ORDER_TRANSITION", `Cannot delay ${row.status} order.`, "Select active order.");
  }
  const schedule = delayOrderSchedule(row.status, JSON.parse(row.schedule_json) as OrderSchedule, delayMinutes);
  const nextTrans = getNextTransitionAt(row.status, schedule)?.toISOString() ?? null;
  const maxRow = await db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM order_events WHERE order_id = ?")
    .bind(orderId)
    .first<{ m: number }>();
  const nextEta = row.eta_minutes + delayMinutes;
  await db.batch([
    db
      .prepare("UPDATE orders SET schedule_json = ?, next_transition_at = ?, eta_minutes = ?, delayed_extra_minutes = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(schedule), nextTrans, nextEta, row.delayed_extra_minutes + delayMinutes, now.toISOString(), orderId),
    db
      .prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), Number(maxRow?.m ?? 0) + 1, orderId, row.status, `Kitchen reported a ${delayMinutes}-minute delay. Updated ETA: ${nextEta} min.`, now.toISOString()),
  ]);
  return trackOrder(db, user, orderId, now);
}

/**
 * Per-order demo speed control (e.g. 4x). Strictly owner-scoped and forward-only:
 * never skips or reverses states, only compresses remaining future transitions.
 */
export async function speedUpOrder(
  db: D1Database,
  user: SafeUser,
  orderId: string,
  speedMultiplier: number,
  now: Date,
) {
  await tickSimulator(db, now);
  const row = await db
    .prepare("SELECT status, schedule_json FROM orders WHERE id = ? AND user_id = ?")
    .bind(orderId, user.id)
    .first<{ status: OrderStatus; schedule_json: string }>();
  if (!row) throw new TwiggyDomainError("ORDER_NOT_FOUND", "Order not found.", "Check the order ID.");
  if (row.status === "DELIVERED" || row.status === "CANCELLED") {
    throw new TwiggyDomainError("INVALID_ORDER_TRANSITION", `Cannot speed up ${row.status} order.`, "Select an active order.");
  }
  const origSchedule = JSON.parse(row.schedule_json) as OrderSchedule;
  const nextSchedule = accelerateOrderSchedule(row.status, origSchedule, now, speedMultiplier);
  const nextTrans = getNextTransitionAt(row.status, nextSchedule)?.toISOString() ?? null;
  const maxRow = await db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM order_events WHERE order_id = ?")
    .bind(orderId)
    .first<{ m: number }>();
  await db.batch([
    db
      .prepare("UPDATE orders SET schedule_json = ?, next_transition_at = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(JSON.stringify(nextSchedule), nextTrans, now.toISOString(), orderId, user.id),
    db
      .prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(
        crypto.randomUUID(),
        Number(maxRow?.m ?? 0) + 1,
        orderId,
        row.status,
        `Demo speed set to ${speedMultiplier}× (remaining stages accelerated; no states skipped or reversed).`,
        now.toISOString(),
      ),
  ]);
  return trackOrder(db, user, orderId, now);
}

export {
  buildSafetyReceiptLine,
  calculateEtaMinutes,
  checkDish,
  computeExactGroupSplit,
  isRestaurantOpen,
  mapDishForGuard,
  solveGroupMeal,
  type DishRow,
  type RestaurantRow,
};
