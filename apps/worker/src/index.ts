import {
  ALLERGEN_SAFETY_DISCLAIMER,
  AddToCartInputSchema,
  CITY_CENTROIDS,
  CancelOrderInputSchema,
  CreateMcpTokenRequestSchema,
  DietSchema,
  GetMenuInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  TwiggyDomainError,
  UpdateCartItemInputSchema,
  UpdateProfileRequestSchema,
  buildOrderSchedule,
  calculateOrderPricing,
  createErrorPayload,
  createOutOfCityError,
  getMinutesInIST,
  getNextTransitionAt,
  isSameCity,
  normalizeUserAllergens,
  resolveClock,
  rupeesToPaise,
  type City,
  type Diet,
} from "@twiggy/core";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { sha256Hex } from "./crypto.js";
import {
  addToCart,
  authByBearer,
  authBySession,
  buildSafetyReceiptLine,
  calculateEtaMinutes,
  cancelOrder,
  checkDish,
  cleanupExpiredData,
  clearCart,
  computeExactGroupSplit,
  createMcpToken,
  d1ReadWithRetry,
  delayOrder,
  getLocalOpenSuggestions,
  getMenu,
  isRestaurantOpen,
  mapDishForGuard,
  placeOrder,
  previewOrder,
  searchRestaurants,
  solveGroupMeal,
  speedUpOrder,
  tickSimulator,
  trackOrder,
  updateCartItem,
  verifyCsrf,
  viewCart,
  type D1Database,
  type DishRow,
  type RestaurantRow,
  type SafeUser,
} from "./db.js";
import { AuthDO, ChatDO, McpDO, RateLimitDO, type WorkerEnv } from "./dos.js";
import { createSoftBurstLimiter, safeJsonParse } from "./guards.js";

export { AuthDO, ChatDO, McpDO, RateLimitDO };
export type Env = WorkerEnv;

const SESSION_COOKIE = "twiggy_session";
const CSRF_COOKIE = "twiggy_csrf";
const MAX_JSON_BYTES = 32 * 1024;
const MAX_MCP_BYTES = 64 * 1024;
const softBurst = createSoftBurstLimiter({ limit: 600, windowMs: 60_000, maxEntries: 5_000 });
const READY_CACHE_MS = 60_000;
const WEATHER_CACHE_MS = 10 * 60_000;
let readyCache: { count: number; expiresAtMs: number } | null = null;
const weatherCache = new Map<string, { value: { source: "open-meteo" | "unavailable"; temperatureC: number | null; isRainy: boolean }; expiresAtMs: number }>();

type DoMap = Record<string, DurableObjectNamespaceLike | undefined>;
type AppVars = { requestId: string; doExports: DoMap };
type AppCtx = Context<{ Bindings: Env; Variables: AppVars }>;

function getNow(env: Env): Date {
  return resolveClock(env.SIM_CLOCK_ISO);
}

function getSpeed(env: Env): number {
  const n = Number(env.SIMULATOR_SPEED_MULTIPLIER ?? "1");
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function getDoNs(c: AppCtx, exportName: "AuthDO" | "ChatDO" | "McpDO" | "RateLimitDO", fallback?: DurableObjectNamespaceLike): DurableObjectNamespaceLike {
  const ns = c.get("doExports")[exportName] ?? fallback;
  if (!ns) {
    throw new TwiggyDomainError("INTERNAL_ERROR", `Durable Object binding "${exportName}" is unavailable.`, "Redeploy Worker.");
  }
  return ns;
}

function extractBearer(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return m?.[1]?.trim() || undefined;
}

function clientIp(c: AppCtx): string {
  return c.req.header("cf-connecting-ip") ?? c.req.header("x-real-ip") ?? "unknown";
}

function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function enforceRateLimit(
  c: AppCtx,
  opts: { bucketKey: string; limit: number; windowSeconds: number; message?: string },
): Promise<Response | null> {
  const requestId = c.get("requestId");
  const rlNs = getDoNs(c, "RateLimitDO", c.env.RATE_LIMIT_DO);
  const shardName = `rl:${opts.bucketKey.split(":")[0] ?? "default"}:${opts.bucketKey.slice(-1)}`;
  const body = JSON.stringify({ key: opts.bucketKey, limit: opts.limit, windowSeconds: opts.windowSeconds });
  let data: { allowed: boolean; remaining: number; retryAfterSeconds: number } | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const stub = rlNs.getByName(shardName);
      const res = await stub.fetch("https://rl.internal/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (!res.ok) throw new Error(`RL_HTTP_${res.status}`);
      data = (await res.json()) as { allowed: boolean; remaining: number; retryAfterSeconds: number };
      break;
    } catch {
      if (attempt === 1) {
        return c.json(
          {
            error: {
              ...createErrorPayload(
                "INTERNAL_ERROR",
                "Rate limiter is temporarily busy. Please retry in a few seconds.",
                "Wait 2s and retry.",
              ),
              requestId,
            },
          },
          503,
          { "Retry-After": "2", "X-Request-Id": requestId },
        );
      }
    }
  }
  if (data && !data.allowed) {
    return c.json(
      {
        error: {
          ...createErrorPayload(
            "RATE_LIMITED",
            opts.message ?? "Too many requests. Please slow down and try again.",
            `Wait ${data.retryAfterSeconds}s and retry.`,
          ),
          requestId,
        },
      },
      429,
      { "Retry-After": String(data.retryAfterSeconds), "X-Request-Id": requestId },
    );
  }
  return null;
}

async function requireAuth(c: AppCtx, checkCsrf = true) {
  const now = getNow(c.env);
  const bearer = extractBearer(c.req.header("authorization"));
  if (bearer) {
    const auth = await authByBearer(c.env.DB, bearer, now);
    if (!auth) throw new TwiggyDomainError("UNAUTHENTICATED", "Invalid bearer token.", "Send a valid token.");
    return { user: auth.user, via: "bearer" as const, bearer };
  }
  const ses = getCookie(c, SESSION_COOKIE);
  const auth = await authBySession(c.env.DB, ses, now);
  if (!auth) throw new TwiggyDomainError("UNAUTHENTICATED", "Authentication required.", "Log in or send a Bearer token.");
  if (checkCsrf && ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
    const csrfOk = await verifyCsrf(c.req.header("x-csrf-token"), getCookie(c, CSRF_COOKIE), auth.csrfTokenHash);
    if (!csrfOk) throw new TwiggyDomainError("FORBIDDEN", "Invalid CSRF token.", "Send x-csrf-token matching twiggy_csrf cookie.");
  }
  return { user: auth.user, via: "cookie" as const, bearer: undefined };
}

function setCookies(c: AppCtx, sessionToken: string, csrfToken: string) {
  const isHttps = c.req.url.startsWith("https://");
  const maxAge = 7 * 24 * 60 * 60;
  setCookie(c, SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? "None" : "Lax",
    path: "/",
    maxAge,
  });
  setCookie(c, CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    secure: isHttps,
    sameSite: isHttps ? "None" : "Lax",
    path: "/",
    maxAge,
  });
}

async function readJsonLimited(c: AppCtx, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const cl = Number(c.req.header("content-length") ?? "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new TwiggyDomainError("VALIDATION_ERROR", `Request body exceeds ${maxBytes} bytes.`, "Send a smaller JSON payload.");
  }
  const raw = await c.req.text();
  if (raw.length > maxBytes) {
    throw new TwiggyDomainError("VALIDATION_ERROR", `Request body exceeds ${maxBytes} bytes.`, "Send a smaller JSON payload.");
  }
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new TwiggyDomainError("VALIDATION_ERROR", "Invalid JSON body.", "Check JSON syntax and retry.");
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

app.use("*", async (c, next) => {
  const rawCtx = c.executionCtx as unknown as { doExports?: DoMap; exports?: DoMap };
  c.set("doExports", rawCtx?.doExports ?? rawCtx?.exports ?? {});
  const requestId = c.req.header("x-request-id") ?? crypto.randomUUID();
  c.set("requestId", requestId);
  const origin = c.req.header("origin");
  const allowed = (c.env.APP_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const okOrigin = origin && (allowed.includes(origin) || allowed.includes("*")) ? origin : undefined;

  if (c.req.method === "OPTIONS") {
    const h = new Headers(SECURITY_HEADERS);
    h.set("X-Request-Id", requestId);
    if (okOrigin) {
      h.set("Access-Control-Allow-Origin", okOrigin);
      h.set("Access-Control-Allow-Credentials", "true");
    }
    h.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    h.set("Access-Control-Allow-Headers", "Content-Type,Authorization,X-CSRF-Token,Last-Event-ID,MCP-Protocol-Version,Mcp-Session-Id,Mcp-Method,Mcp-Name,X-Request-Id");
    return new Response(null, { status: 204, headers: h });
  }

  // Zero-cost in-isolate burst guard (protects D1 & DO quotas before hitting storage)
  if (c.req.path !== "/health") {
    const burst = softBurst.check(clientIp(c));
    if (!burst.allowed) {
      return c.json(
        {
          error: {
            ...createErrorPayload(
              "RATE_LIMITED",
              "Too many requests from this IP. Please slow down.",
              `Wait ${burst.retryAfterSeconds}s and retry.`,
            ),
            requestId,
          },
        },
        429,
        { ...SECURITY_HEADERS, "Retry-After": String(burst.retryAfterSeconds), "X-Request-Id": requestId },
      );
    }
  }

  // Body size check on Content-Length early before parsing
  const cl = Number(c.req.header("content-length") ?? "0");
  const limit = c.req.path === "/mcp" ? MAX_MCP_BYTES : MAX_JSON_BYTES;
  if (Number.isFinite(cl) && cl > limit) {
    return c.json(
      { error: { ...createErrorPayload("VALIDATION_ERROR", `Payload too large (max ${limit} bytes).`, "Reduce request size."), requestId } },
      413,
      { ...SECURITY_HEADERS, "X-Request-Id": requestId },
    );
  }

  await next();
  if (okOrigin) {
    c.header("Access-Control-Allow-Origin", okOrigin);
    c.header("Access-Control-Allow-Credentials", "true");
  }
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!c.res.headers.has(k)) c.header(k, v);
  }
  c.header("X-Request-Id", requestId);
});

app.onError((err, c) => {
  const requestId = c.get("requestId") ?? crypto.randomUUID();
  if (err instanceof TwiggyDomainError) {
    return c.json({ error: { ...err.toPayload(), requestId } }, err.httpStatus as 400);
  }
  if (err instanceof z.ZodError) {
    return c.json(
      { error: { ...createErrorPayload("VALIDATION_ERROR", "Validation failed.", "Fix fields and retry.", { issues: err.issues }), requestId } },
      400,
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/D1_ERROR|sqlite|database|overloaded|unavailable/i.test(msg)) {
    return c.json(
      {
        error: {
          ...createErrorPayload(
            "INTERNAL_ERROR",
            "Database is temporarily busy. Please try again in a few seconds.",
            "Retry shortly or refresh.",
          ),
          requestId,
        },
      },
      503,
      { "Retry-After": "3" },
    );
  }
  console.error(JSON.stringify({ level: "error", requestId, msg }));
  return c.json(
    { error: { ...createErrorPayload("INTERNAL_ERROR", "Unexpected server error.", "Retry shortly."), requestId } },
    500,
  );
});

app.notFound((c) => {
  const requestId = c.get("requestId") ?? crypto.randomUUID();
  return c.json(
    {
      error: {
        ...createErrorPayload("NOT_FOUND", `Route ${c.req.method} ${c.req.path} not found.`, "Check the endpoint path."),
        requestId,
      },
    },
    404,
    { ...SECURITY_HEADERS, "X-Request-Id": requestId },
  );
});

// Pure liveness check: zero DB, zero AI, zero DO!
app.get("/health", (c) =>
  c.json({ status: "ok", runtime: "cloudflare-workers", time: new Date().toISOString() }),
);

// Deep DB check: rate-limited strictly to once per 24h globally (free-tier safe!)
app.get("/health/deep", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `health_deep:${utcDayKey(new Date())}:g`,
    limit: 1,
    windowSeconds: 86_400,
    message: "/health/deep is capped at once per day to protect free D1 quotas. Use /health for routine checks.",
  });
  if (limited) return limited;
  const row = await d1ReadWithRetry(() =>
    c.env.DB.prepare("SELECT COUNT(*) AS restaurants FROM restaurants").first<{ restaurants: number }>(),
  );
  return c.json({
    status: "ok",
    db: "ok",
    restaurants: Number(row?.restaurants ?? 0),
    checkedAt: new Date().toISOString(),
  });
});

app.get("/ready", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `ready:${clientIp(c)}`,
    limit: 30,
    windowSeconds: 60,
  });
  if (limited) return limited;
  const nowMs = Date.now();
  let restaurants = readyCache && readyCache.expiresAtMs > nowMs ? readyCache.count : null;
  if (restaurants === null) {
    const row = await d1ReadWithRetry(() =>
      c.env.DB.prepare("SELECT COUNT(*) AS restaurants FROM restaurants").first<{ restaurants: number }>(),
    );
    restaurants = Number(row?.restaurants ?? 0);
    readyCache = { count: restaurants, expiresAtMs: nowMs + READY_CACHE_MS };
  }
  return c.json({
    status: "ready",
    runtime: "cloudflare-workers-do-d1",
    restaurants,
    llmConfigured: Boolean(c.env.AI || c.env.GEMINI_API_KEY?.trim()),
    geminiFallbackConfigured: Boolean(c.env.GEMINI_API_KEY?.trim()),
    features: {
      preferenceMemory: true,
      liveTrackingSse: true,
      groupOrder: true,
      mealSolver: true,
      safetyReceipt: true,
      lateRescue: true,
      hinglish: true,
      voice: true,
      weatherSuggestions: true,
    },
  });
});

// REQUIRED CONTRACT: POST /api/eval/token (forwarded to AuthDO for 100k PBKDF2!)
app.post("/api/eval/token", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `evaltok:${clientIp(c)}`,
    limit: 120,
    windowSeconds: 60,
  });
  if (limited) return limited;
  const raw = await readJsonLimited(c);
  const authNs = getDoNs(c, "AuthDO", c.env.AUTH_DO);
  const shard = `eval:${Math.floor(Math.random() * 4)}`;
  return authNs.getByName(shard).fetch("https://auth.internal/eval-token", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Request-Id": c.get("requestId") },
    body: JSON.stringify(raw),
  });
});

// Auth & profile (signup/login forwarded to AuthDO for 100k PBKDF2 + legacy rehash!)
app.post("/api/auth/signup", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `signup:${clientIp(c)}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (limited) return limited;
  const raw = (await readJsonLimited(c)) as { email?: string };
  const authNs = getDoNs(c, "AuthDO", c.env.AUTH_DO);
  const key = String(raw?.email ?? clientIp(c)).trim().toLowerCase().slice(0, 80);
  const doRes = await authNs.getByName(`auth:${key}`).fetch("https://auth.internal/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Request-Id": c.get("requestId") },
    body: JSON.stringify(raw),
  });
  if (!doRes.ok) return doRes;
  const data = (await doRes.json()) as { user: SafeUser; sessionToken: string; csrfToken: string };
  setCookies(c, data.sessionToken, data.csrfToken);
  return c.json({ user: data.user, csrfToken: data.csrfToken }, 201);
});

app.post("/api/auth/login", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `login:${clientIp(c)}`,
    limit: 40,
    windowSeconds: 60,
  });
  if (limited) return limited;
  const raw = (await readJsonLimited(c)) as { email?: string };
  const key = String(raw?.email ?? clientIp(c)).trim().toLowerCase().slice(0, 80);
  if (raw?.email) {
    const emailHash = (await sha256Hex(key)).slice(0, 16);
    const acctLimit = await enforceRateLimit(c, {
      bucketKey: `login_acct:${emailHash}`,
      limit: 15,
      windowSeconds: 300,
      message: "Too many login attempts for this account. Please wait a few minutes.",
    });
    if (acctLimit) return acctLimit;
  }
  const authNs = getDoNs(c, "AuthDO", c.env.AUTH_DO);
  const doRes = await authNs.getByName(`auth:${key}`).fetch("https://auth.internal/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Request-Id": c.get("requestId") },
    body: JSON.stringify(raw),
  });
  if (!doRes.ok) return doRes;
  const data = (await doRes.json()) as { user: SafeUser; sessionToken: string; csrfToken: string };
  setCookies(c, data.sessionToken, data.csrfToken);
  return c.json({ user: data.user, csrfToken: data.csrfToken });
});

app.post("/api/auth/logout", async (c) => {
  const ses = getCookie(c, SESSION_COOKIE);
  if (ses) {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?")
      .bind(getNow(c.env).toISOString(), await sha256Hex(ses))
      .run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  deleteCookie(c, CSRF_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/auth/session", async (c) => {
  const ses = getCookie(c, SESSION_COOKIE);
  if (!ses) return c.json({ authenticated: false, user: null, csrfToken: null });
  const auth = await authBySession(c.env.DB, ses, getNow(c.env));
  if (!auth) return c.json({ authenticated: false, user: null, csrfToken: null });
  return c.json({ authenticated: true, user: auth.user, csrfToken: getCookie(c, CSRF_COOKIE) ?? null });
});

app.get("/api/auth/me", async (c) => {
  const auth = await requireAuth(c, false);
  return c.json({ user: auth.user, csrfToken: getCookie(c, CSRF_COOKIE) ?? null });
});

app.get("/api/profile", async (c) => {
  const auth = await requireAuth(c, false);
  return c.json({ user: auth.user });
});

app.patch("/api/profile", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `profile:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const patch = UpdateProfileRequestSchema.parse(await readJsonLimited(c));
  const nextCity = patch.city ?? auth.user.city;
  const centroid = CITY_CENTROIDS[nextCity];
  const allergens = patch.allergens ? normalizeUserAllergens(patch.allergens) : auth.user.allergens;
  const budgetPaise =
    patch.defaultBudgetRupees !== undefined
      ? patch.defaultBudgetRupees === null ? null : rupeesToPaise(patch.defaultBudgetRupees)
      : auth.user.defaultBudgetPaise;

  await c.env.DB.prepare(
    "UPDATE users SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget_paise = ?, updated_at = ? WHERE id = ?",
  )
    .bind(
      patch.name ?? auth.user.name,
      patch.address ?? auth.user.address,
      nextCity,
      patch.lat ?? (patch.city && patch.city !== auth.user.city ? centroid.lat : auth.user.lat),
      patch.lng ?? (patch.city && patch.city !== auth.user.city ? centroid.lng : auth.user.lng),
      patch.diet ?? auth.user.diet,
      JSON.stringify(allergens),
      budgetPaise,
      getNow(c.env).toISOString(),
      auth.user.id,
    )
    .run();

  const updated = await authBySession(c.env.DB, getCookie(c, SESSION_COOKIE), getNow(c.env));
  const user = updated?.user ?? {
    ...auth.user,
    name: patch.name ?? auth.user.name,
    address: patch.address ?? auth.user.address,
    city: nextCity,
    diet: patch.diet ?? auth.user.diet,
    allergens,
    defaultBudgetPaise: budgetPaise,
    defaultBudgetRupees: budgetPaise !== null ? budgetPaise / 100 : null,
  };
  return c.json({ user });
});

// Tokens
app.get("/api/tokens", async (c) => {
  const auth = await requireAuth(c, false);
  const { results } = await d1ReadWithRetry(() =>
    c.env.DB.prepare(
      "SELECT id, label, expires_at AS expiresAt, last_used_at AS lastUsedAt, revoked_at AS revokedAt, created_at AS createdAt FROM mcp_tokens WHERE user_id = ? ORDER BY created_at DESC",
    ).bind(auth.user.id).all(),
  );
  return c.json({ tokens: results });
});

app.post("/api/tokens", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `tok:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const input = CreateMcpTokenRequestSchema.parse(await readJsonLimited(c));
  return c.json(await createMcpToken(c.env.DB, auth.user.id, input.label, input.expiresInDays, getNow(c.env)), 201);
});

app.delete("/api/tokens/:id", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `tok:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const res = await c.env.DB.prepare(
    "UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  ).bind(getNow(c.env).toISOString(), c.req.param("id"), auth.user.id).run();
  if ((res.meta.changes ?? 0) === 0) throw new TwiggyDomainError("NOT_FOUND", "Token not found.", "Refresh list.");
  return c.json({ ok: true });
});

// Commerce
app.get("/api/restaurants", async (c) => {
  const auth = await requireAuth(c, false);
  const q = c.req.query();
  const parsed = SearchRestaurantsInputSchema.parse({
    city: q.city || undefined,
    query: q.query || undefined,
    cuisine: q.cuisine || undefined,
    vegOnly: q.vegOnly === "true" ? true : undefined,
    maxPriceRupees: q.maxPriceRupees ? Number(q.maxPriceRupees) : undefined,
    minRating: q.minRating ? Number(q.minRating) : undefined,
    maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
    minSpiceLevel: q.minSpiceLevel !== undefined && q.minSpiceLevel !== "" ? Number(q.minSpiceLevel) : undefined,
    maxSpiceLevel: q.maxSpiceLevel !== undefined && q.maxSpiceLevel !== "" ? Number(q.maxSpiceLevel) : undefined,
    openOnly: q.openOnly !== "false",
    includeSafeDishesOnly: q.includeSafeDishesOnly !== "false",
    page: q.page ? Number(q.page) : 1,
    pageSize: q.pageSize ? Number(q.pageSize) : 15,
  });
  return c.json(await searchRestaurants(c.env.DB, auth.user, parsed, getNow(c.env)));
});

app.get("/api/restaurants/:id/menu", async (c) => {
  const auth = await requireAuth(c, false);
  const q = c.req.query();
  const parsed = GetMenuInputSchema.parse({
    restaurantId: c.req.param("id"),
    query: q.query || undefined,
    vegOnly: q.vegOnly === "true" ? true : undefined,
    maxPriceRupees: q.maxPriceRupees ? Number(q.maxPriceRupees) : undefined,
    minSpiceLevel: q.minSpiceLevel !== undefined && q.minSpiceLevel !== "" ? Number(q.minSpiceLevel) : undefined,
    maxSpiceLevel: q.maxSpiceLevel !== undefined && q.maxSpiceLevel !== "" ? Number(q.maxSpiceLevel) : undefined,
    includeBlocked: q.includeBlocked !== "false",
    includeDescription: q.includeDescription === "true",
  });
  return c.json(await getMenu(c.env.DB, auth.user, parsed, getNow(c.env)));
});

app.get("/api/cart", async (c) => c.json(await viewCart(c.env.DB, (await requireAuth(c, false)).user, getNow(c.env))));
app.post("/api/cart/items", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `cart:${auth.user.id}`, limit: 120, windowSeconds: 60 });
  if (limited) return limited;
  return c.json(await addToCart(c.env.DB, auth.user, AddToCartInputSchema.parse(await readJsonLimited(c)), getNow(c.env)));
});
app.patch("/api/cart/items/:dishId", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `cart:${auth.user.id}`, limit: 120, windowSeconds: 60 });
  if (limited) return limited;
  const body = z.object({ quantity: z.number().int().min(0).max(50) }).parse(await readJsonLimited(c));
  return c.json(await updateCartItem(c.env.DB, auth.user, UpdateCartItemInputSchema.parse({ dishId: c.req.param("dishId"), quantity: body.quantity }), getNow(c.env)));
});
app.delete("/api/cart", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `cart:${auth.user.id}`, limit: 120, windowSeconds: 60 });
  if (limited) return limited;
  return c.json(await clearCart(c.env.DB, auth.user, getNow(c.env)));
});

// Orders & SSE
app.post("/api/orders/preview", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  return c.json(await previewOrder(c.env.DB, auth.user, PreviewOrderInputSchema.parse(await readJsonLimited(c)), getNow(c.env)));
});

app.post("/api/orders", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const res = await placeOrder(c.env.DB, auth.user, PlaceOrderInputSchema.parse(await readJsonLimited(c)), getNow(c.env), getSpeed(c.env));
  return c.json(res, res.idempotentReplay ? 200 : 201);
});

app.get("/api/orders", async (c) => {
  const auth = await requireAuth(c, false);
  await tickSimulator(c.env.DB, getNow(c.env));
  const { results } = await d1ReadWithRetry(() =>
    c.env.DB.prepare(
      "SELECT o.id, o.restaurant_id AS restaurantId, r.name AS restaurantName, o.status, o.total_paise AS totalPaise, o.eta_minutes AS etaMinutes, o.delayed_extra_minutes AS delayedExtraMinutes, o.created_at AS createdAt FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 50",
    ).bind(auth.user.id).all<Record<string, unknown>>(),
  );
  return c.json({
    orders: results.map((r) => ({
      ...r,
      totalRupees: Number(r.totalPaise) / 100,
      canCancel: r.status === "PLACED" || r.status === "ACCEPTED",
    })),
  });
});

app.get("/api/orders/:id", async (c) => c.json(await trackOrder(c.env.DB, (await requireAuth(c, false)).user, c.req.param("id"), getNow(c.env))));
app.post("/api/orders/:id/cancel", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const body = CancelOrderInputSchema.omit({ orderId: true }).parse(await readJsonLimited(c));
  return c.json(await cancelOrder(c.env.DB, auth.user, c.req.param("id"), body.reason, getNow(c.env)));
});
app.post("/api/orders/:id/demo-delay", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const body = z.object({ delayMinutes: z.number().int().min(1).max(120).default(20) }).parse(await readJsonLimited(c));
  return c.json(await delayOrder(c.env.DB, auth.user, c.req.param("id"), body.delayMinutes, getNow(c.env)));
});

// Per-order demo speed control (never global, strict ownership check, forward-only)
app.post("/api/orders/:id/demo-speed", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const body = z.object({ speedMultiplier: z.literal(4).default(4) }).parse(await readJsonLimited(c));
  return c.json(await speedUpOrder(c.env.DB, auth.user, c.req.param("id"), body.speedMultiplier, getNow(c.env)));
});

app.get("/api/orders/:id/events", async (c) => {
  const auth = await requireAuth(c, false);
  const limited = await enforceRateLimit(c, { bucketKey: `osse:${auth.user.id}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const orderId = c.req.param("id");
  let lastId = Number(c.req.header("last-event-id") ?? "0") || 0;
  // Validate ownership & initial state synchronously so errors return proper JSON status
  const initialOrder = await trackOrder(c.env.DB, auth.user, orderId, getNow(c.env));

  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const emitOrder = (order: typeof initialOrder) => {
        const unseen = order.events.filter((e) => Number(e.seq) > lastId);
        for (const e of unseen) {
          lastId = Math.max(lastId, Number(e.seq));
          write(
            `id: ${e.seq}\nevent: order_update\ndata: ${JSON.stringify({ ...e, orderId, orderStatus: order.status, canCancel: order.canCancel, cancelWindowEndsAt: order.cancelWindowEndsAt, etaMinutes: order.etaMinutes, delayedExtraMinutes: order.delayedExtraMinutes })}\n\n`,
          );
        }
        const isTerminal = order.status === "DELIVERED" || order.status === "CANCELLED";
        if (isTerminal) {
          write(`event: terminal\ndata: ${JSON.stringify({ orderId, status: order.status })}\n\n`);
          return true;
        }
        write(
          `event: heartbeat\ndata: ${JSON.stringify({ orderId, status: order.status, canCancel: order.canCancel, cancelWindowEndsAt: order.cancelWindowEndsAt })}\n\n`,
        );
        return false;
      };

      try {
        write("retry: 4000\n\n");
        if (emitOrder(initialOrder)) {
          if (!closed) controller.close();
          closed = true;
          return;
        }
        // Hold stream open cleanly up to ~20s (5 checks × 4s) to slash reconnect churn on Workers Free Tier
        for (let tick = 0; tick < 5 && !closed; tick += 1) {
          await new Promise((r) => setTimeout(r, 4000));
          if (closed) break;
          const next = await trackOrder(c.env.DB, auth.user, orderId, getNow(c.env));
          if (emitOrder(next)) break;
        }
      } catch {
        // stream client disconnected or transient read failed; browser will reconnect with Last-Event-ID
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            // already closed
          }
          closed = true;
        }
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
});

// G2, S2, S3, Weather
app.get("/api/preferences/usuals", async (c) => {
  const auth = await requireAuth(c, false);
  const { results: orders } = await d1ReadWithRetry(() =>
    c.env.DB.prepare(
      "SELECT o.id, o.restaurant_id, o.created_at, r.name, r.is_open, r.open_hours FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.user_id = ? AND o.status != 'CANCELLED' ORDER BY o.created_at DESC LIMIT 10",
    ).bind(auth.user.id).all<{ id: string; restaurant_id: string; created_at: string; name: string; is_open: number; open_hours: string }>(),
  );
  const seen = new Set<string>();
  const usuals = [];
  for (const o of orders) {
    if (seen.has(o.restaurant_id)) continue;
    seen.add(o.restaurant_id);
    const { results: items } = await d1ReadWithRetry(() =>
      c.env.DB.prepare("SELECT d.* FROM order_items oi JOIN dishes d ON d.id = oi.dish_id WHERE oi.order_id = ?").bind(o.id).all<DishRow>(),
    );
    const openNow = isRestaurantOpen({ isOpen: o.is_open === 1, openHours: o.open_hours }, getNow(c.env));
    const allSafeNow = openNow && items.every((d) => checkDish(auth.user, mapDishForGuard(d)).allowed);
    usuals.push({ restaurantId: o.restaurant_id, restaurantName: o.name, isOpenNow: openNow, allSafeNow, lastOrderedAt: o.created_at, disclaimer: ALLERGEN_SAFETY_DISCLAIMER });
    if (usuals.length >= 3) break;
  }
  return c.json({ usuals });
});

app.post("/api/solver", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, {
    bucketKey: `solver:${auth.user.id}`,
    limit: 20,
    windowSeconds: 60,
    message: "Too many Meal Solver runs. Please wait a moment.",
  });
  if (limited) return limited;
  const body = z.object({
    maxBudgetRupees: z.number().finite().positive().nullable().optional(),
    maxEtaMinutes: z.number().int().min(10).max(180).nullable().optional(),
    diners: z.array(z.object({ label: z.string().min(1).max(40), diet: DietSchema, allergens: z.array(z.string().max(40)).max(20).default([]) })).min(1).max(12),
  }).parse(await readJsonLimited(c));

  const { results: restRows } = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT * FROM restaurants WHERE city = ?").bind(auth.user.city).all<RestaurantRow>());
  const { results: dishRows } = restRows.length
    ? await d1ReadWithRetry(() => c.env.DB.prepare(`SELECT * FROM dishes WHERE restaurant_id IN (${restRows.map(() => "?").join(",")})`).bind(...restRows.map((r) => r.id)).all<DishRow>())
    : { results: [] as DishRow[] };
  const byRest = new Map<string, ReturnType<typeof mapDishForGuard>[]>();
  for (const d of dishRows) {
    const arr = byRest.get(d.restaurant_id) ?? [];
    arr.push(mapDishForGuard(d));
    byRest.set(d.restaurant_id, arr);
  }
  return c.json(solveGroupMeal({
    diners: body.diners.map((d, i) => ({ id: `d-${i + 1}`, label: d.label, diet: d.diet, allergens: d.allergens })),
    restaurants: restRows.map((r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open === 1 })),
    dishesByRestaurant: byRest,
    userLocation: { lat: auth.user.lat, lng: auth.user.lng },
    maxBudgetPaise: body.maxBudgetRupees ? rupeesToPaise(body.maxBudgetRupees) : null,
    maxEtaMinutes: body.maxEtaMinutes ?? null,
    now: getNow(c.env),
    maxSolutions: 3,
  }));
});

app.get("/api/dishes/:dishId/why-not", async (c) => {
  const auth = await requireAuth(c, false);
  const dishRow = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT * FROM dishes WHERE id = ?").bind(c.req.param("dishId")).first<DishRow>());
  if (!dishRow) throw new TwiggyDomainError("DISH_NOT_FOUND", "Dish not found.", "Check dish ID.");
  const rest = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT * FROM restaurants WHERE id = ?").bind(dishRow.restaurant_id).first<RestaurantRow>());
  if (!rest) throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Restaurant not found.", "Try another dish.");
  const dish = mapDishForGuard(dishRow);
  const eta = calculateEtaMinutes(dish.prepMinutes, { lat: rest.lat, lng: rest.lng }, { lat: auth.user.lat, lng: auth.user.lng });
  return c.json(buildSafetyReceiptLine({
    user: auth.user,
    dish,
    restaurant: { name: rest.name, isOpen: rest.is_open === 1, openHours: rest.open_hours },
    quantity: 1,
    etaMinutes: eta,
    orderTotalPaise: dish.pricePaise,
    now: getNow(c.env),
  }));
});

app.get("/api/suggestions", async (c) => {
  const auth = await requireAuth(c, false);
  const limited = await enforceRateLimit(c, { bucketKey: `sugg:${auth.user.id}`, limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  const now = getNow(c.env);
  const hour = Math.floor(getMinutesInIST(now) / 60);
  const timeOfDay = hour >= 6 && hour < 11 ? "breakfast" : hour >= 11 && hour < 16 ? "lunch" : hour >= 16 && hour < 19 ? "snack" : hour >= 19 && hour < 23 ? "dinner" : "late_night";
  const cityKey = auth.user.city;
  const cachedWeather = weatherCache.get(cityKey);
  let weather = { source: "unavailable" as "open-meteo" | "unavailable", temperatureC: null as number | null, isRainy: false };
  if (cachedWeather && cachedWeather.expiresAtMs > Date.now()) {
    weather = cachedWeather.value;
  } else {
    try {
      const pt = CITY_CENTROIDS[auth.user.city as City];
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${pt.lat}&longitude=${pt.lng}&current=temperature_2m,precipitation,rain`, { signal: AbortSignal.timeout(2500) });
      if (r.ok) {
        const d = (await r.json()) as { current?: { temperature_2m?: number; precipitation?: number; rain?: number } };
        weather = {
          source: "open-meteo",
          temperatureC: typeof d.current?.temperature_2m === "number" ? Number(d.current.temperature_2m.toFixed(1)) : null,
          isRainy: (d.current?.rain ?? 0) + (d.current?.precipitation ?? 0) > 0,
        };
        weatherCache.set(cityKey, { value: weather, expiresAtMs: Date.now() + WEATHER_CACHE_MS });
      }
    } catch { /* fail silently */ }
  }
  const diet = auth.user.diet;
  const allergens = new Set(auth.user.allergens);
  const dietChip =
    diet === "jain"
      ? { label: "Light Jain meal", prompt: "Get me a light Jain meal", reason: "Jain-safe" }
      : diet === "eggetarian"
        ? { label: "Egg special under ₹300", prompt: "Find a tasty egg dish under ₹300", reason: "Eggetarian pick" }
        : diet === "nonveg"
          ? { label: "Spicy biryani under ₹350", prompt: "Find a spicy biryani under ₹350", reason: "Non-veg pick" }
          : { label: "Quick veg meal under ₹300", prompt: "Find a quick vegetarian meal under ₹300", reason: "Veg-safe" };
  const dessertOk = !allergens.has("dairy") && !allergens.has("gluten");
  const suggestions = [
    ...(weather.isRainy ? [{ label: "Rainy-day spicy comfort", prompt: "Something warm and spicy under ₹300", reason: "Rainy weather" }] : []),
    { label: "Spicy under ₹300", prompt: "Order something spicy under ₹300 in 35 minutes", reason: `${timeOfDay} pick` },
    dietChip,
    dessertOk
      ? { label: "Dessert under ₹150", prompt: "Show a safe dessert under ₹150", reason: "Sweet treat" }
      : { label: "Light healthy bowl", prompt: "Show a light healthy option under ₹300", reason: "Allergen-aware" },
  ].slice(0, 3);
  return c.json({ city: auth.user.city, timeOfDay, weather, suggestions });
});

// S1 Safe Group Order
async function purgeExpiredGroups(db: D1Database, now: Date) {
  await db.prepare("DELETE FROM group_orders WHERE expires_at <= ?").bind(now.toISOString()).run();
}

async function resolveGroup(db: D1Database, token: string, now: Date) {
  await purgeExpiredGroups(db, now);
  const hash = await sha256Hex(token);
  const g = await d1ReadWithRetry(() =>
    db.prepare("SELECT * FROM group_orders WHERE share_token_hash = ?").bind(hash).first<{
      id: string; host_user_id: string; restaurant_id: string | null; city: City; title: string; status: string; placed_order_id: string | null; expires_at: string;
    }>(),
  );
  if (!g) throw new TwiggyDomainError("NOT_FOUND", "Group link invalid or expired.", "Ask host for a new link.");
  return g;
}

async function loadGroupView(db: D1Database, token: string, now: Date) {
  const g = await resolveGroup(db, token, now);
  const { results: participants } = await d1ReadWithRetry(() => db.prepare("SELECT * FROM group_participants WHERE group_id = ? ORDER BY created_at ASC").bind(g.id).all<{ id: string; name: string; diet: Diet; allergens_json: string; spending_cap_paise: number | null; is_host: number }>());
  const { results: items } = await d1ReadWithRetry(() => db.prepare("SELECT gi.id, gi.participant_id, gi.dish_id, gi.quantity, d.name AS dish_name, d.price_paise, d.veg_type, d.jain_friendly FROM group_items gi JOIN dishes d ON d.id = gi.dish_id WHERE gi.group_id = ? ORDER BY gi.created_at ASC").bind(g.id).all<{ id: string; participant_id: string; dish_id: string; quantity: number; dish_name: string; price_paise: number; veg_type: string; jain_friendly: number }>());
  const rest = g.restaurant_id ? await d1ReadWithRetry(() => db.prepare("SELECT id, name, cuisine, is_open, open_hours FROM restaurants WHERE id = ?").bind(g.restaurant_id).first<RestaurantRow>()) : null;
  const split = computeExactGroupSplit(participants.map((p) => ({
    participantId: p.id,
    name: p.name,
    subtotalPaise: items.filter((i) => i.participant_id === p.id).reduce((s, i) => s + i.price_paise * i.quantity, 0),
    spendingCapPaise: p.spending_cap_paise,
  })));
  return {
    groupId: g.id,
    title: g.title,
    city: g.city,
    status: g.status,
    expiresAt: g.expires_at,
    placedOrderId: g.placed_order_id,
    restaurant: rest ? { id: rest.id, name: rest.name, cuisine: rest.cuisine, isOpenNow: isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now) } : null,
    participants: participants.map((p) => ({ id: p.id, name: p.name, diet: p.diet, allergens: safeJsonParse<string[]>(p.allergens_json, []), spendingCapPaise: p.spending_cap_paise, isHost: p.is_host === 1 })),
    items: items.map((i) => ({ id: i.id, participantId: i.participant_id, dishId: i.dish_id, dishName: i.dish_name, quantity: i.quantity, unitPricePaise: i.price_paise, lineTotalPaise: i.price_paise * i.quantity, vegType: i.veg_type, jainFriendly: i.jain_friendly === 1 })),
    split,
    disclaimer: ALLERGEN_SAFETY_DISCLAIMER,
  };
}

app.post("/api/groups", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `grp_new:${auth.user.id}`, limit: 20, windowSeconds: 60 });
  if (limited) return limited;
  const body = z.object({ title: z.string().max(80).optional(), expiresInMinutes: z.number().int().min(5).max(240).default(120) }).parse(await readJsonLimited(c));
  const now = getNow(c.env);
  await purgeExpiredGroups(c.env.DB, now);
  const rawToken = `grp_${crypto.randomUUID().replace(/-/g, "")}`;
  const groupId = crypto.randomUUID();
  const hostPid = crypto.randomUUID();
  const expiresAt = new Date(now.getTime() + body.expiresInMinutes * 60_000).toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO group_orders (id, host_user_id, share_token_hash, city, title, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)")
      .bind(groupId, auth.user.id, await sha256Hex(rawToken), auth.user.city, body.title?.trim() || `${auth.user.name}'s Group Order`, expiresAt, now.toISOString()),
    c.env.DB.prepare("INSERT INTO group_participants (id, group_id, name, diet, allergens_json, spending_cap_paise, is_host, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
      .bind(hostPid, groupId, `${auth.user.name} (Host)`, auth.user.diet, JSON.stringify(auth.user.allergens), auth.user.defaultBudgetPaise, now.toISOString()),
  ]);
  return c.json({ shareToken: rawToken, groupId, hostParticipantId: hostPid, expiresAt }, 201);
});

app.get("/api/groups/:token", async (c) => {
  const limited = await enforceRateLimit(c, { bucketKey: `grp:${clientIp(c)}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  return c.json(await loadGroupView(c.env.DB, c.req.param("token"), getNow(c.env)));
});
app.post("/api/groups/:token/participants", async (c) => {
  const limited = await enforceRateLimit(c, { bucketKey: `grp:${clientIp(c)}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const g = await resolveGroup(c.env.DB, c.req.param("token"), getNow(c.env));
  const pCount = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT COUNT(*) AS n FROM group_participants WHERE group_id = ?").bind(g.id).first<{ n: number }>());
  if (Number(pCount?.n ?? 0) >= 20) throw new TwiggyDomainError("VALIDATION_ERROR", "Group participant limit (20) reached.", "Create a new group order.");
  const body = z.object({ name: z.string().min(1).max(60), diet: DietSchema, allergens: z.array(z.string().max(40)).max(20).default([]), spendingCapRupees: z.number().finite().positive().nullable().optional() }).parse(await readJsonLimited(c));
  const pid = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO group_participants (id, group_id, name, diet, allergens_json, spending_cap_paise, is_host, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)")
    .bind(pid, g.id, body.name.trim(), body.diet, JSON.stringify(normalizeUserAllergens(body.allergens)), body.spendingCapRupees ? rupeesToPaise(body.spendingCapRupees) : null, getNow(c.env).toISOString()).run();
  return c.json({ participant: { id: pid, name: body.name.trim(), diet: body.diet } }, 201);
});

app.post("/api/groups/:token/items", async (c) => {
  const limited = await enforceRateLimit(c, { bucketKey: `grp:${clientIp(c)}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const now = getNow(c.env);
  const token = c.req.param("token");
  const g = await resolveGroup(c.env.DB, token, now);
  const iCount = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT COUNT(*) AS n FROM group_items WHERE group_id = ?").bind(g.id).first<{ n: number }>());
  if (Number(iCount?.n ?? 0) >= 60) throw new TwiggyDomainError("VALIDATION_ERROR", "Group item limit (60 lines) reached.", "Remove unused items or place the order.");
  const body = z.object({ participantId: z.string().min(1), dishId: z.string().min(1), quantity: z.number().int().min(1).max(20).default(1) }).parse(await readJsonLimited(c));
  const p = await c.env.DB.prepare("SELECT * FROM group_participants WHERE id = ? AND group_id = ?").bind(body.participantId, g.id).first<{ id: string; name: string; diet: Diet; allergens_json: string }>();
  if (!p) throw new TwiggyDomainError("NOT_FOUND", "Participant not found.", "Join the group first.");
  const dRow = await c.env.DB.prepare("SELECT * FROM dishes WHERE id = ?").bind(body.dishId).first<DishRow>();
  if (!dRow) throw new TwiggyDomainError("DISH_NOT_FOUND", "Dish not found.", "Check dish ID.");
  const rest = await c.env.DB.prepare("SELECT * FROM restaurants WHERE id = ?").bind(dRow.restaurant_id).first<RestaurantRow>();
  if (!rest) throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Restaurant not found.", "Pick a local open restaurant.");
  if (!isSameCity(g.city, rest.city)) {
    const localSuggestions = await getLocalOpenSuggestions(c.env.DB, g.city, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: g.city,
      localSuggestions,
    });
  }
  if (!isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now)) throw new TwiggyDomainError("RESTAURANT_CLOSED", "Restaurant closed.", "Pick an open one.");
  if (g.restaurant_id && g.restaurant_id !== rest.id) throw new TwiggyDomainError("CART_RESTAURANT_CONFLICT", `Group locked to ${g.restaurant_id}.`, "Pick from same restaurant.");
  const dish = mapDishForGuard(dRow);
  const check = checkDish({ diet: p.diet, allergens: safeJsonParse<string[]>(p.allergens_json, []) }, dish);
  if (!check.allowed && check.code) throw new TwiggyDomainError(check.code, `${dish.name} blocked for ${p.name}: ${check.blockingReasons.join(" ")}`, "Pick a safe dish for this guest.");
  const stmts = [
    c.env.DB.prepare("INSERT INTO group_items (id, group_id, participant_id, dish_id, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), g.id, p.id, dish.id, body.quantity, now.toISOString()),
  ];
  if (!g.restaurant_id) stmts.push(c.env.DB.prepare("UPDATE group_orders SET restaurant_id = ? WHERE id = ?").bind(rest.id, g.id));
  await c.env.DB.batch(stmts);
  return c.json(await loadGroupView(c.env.DB, token, now));
});

app.post("/api/groups/:token/feed-all", async (c) => {
  const limited = await enforceRateLimit(c, { bucketKey: `grp_feed:${clientIp(c)}`, limit: 15, windowSeconds: 60 });
  if (limited) return limited;
  const now = getNow(c.env);
  const g = await resolveGroup(c.env.DB, c.req.param("token"), now);
  const { results: participants } = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT * FROM group_participants WHERE group_id = ?").bind(g.id).all<{ id: string; name: string; diet: Diet; allergens_json: string; spending_cap_paise: number | null }>());
  const { results: restRows } = await d1ReadWithRetry(() => c.env.DB.prepare("SELECT * FROM restaurants WHERE city = ?").bind(g.city).all<RestaurantRow>());
  const { results: dishRows } = restRows.length ? await d1ReadWithRetry(() => c.env.DB.prepare(`SELECT * FROM dishes WHERE restaurant_id IN (${restRows.map(() => "?").join(",")})`).bind(...restRows.map((r) => r.id)).all<DishRow>()) : { results: [] as DishRow[] };
  const byRest = new Map<string, ReturnType<typeof mapDishForGuard>[]>();
  for (const d of dishRows) {
    const arr = byRest.get(d.restaurant_id) ?? [];
    arr.push(mapDishForGuard(d));
    byRest.set(d.restaurant_id, arr);
  }
  const body = z.object({ maxTotalRupees: z.number().finite().positive().optional() }).parse(await readJsonLimited(c));
  return c.json(solveGroupMeal({
    diners: participants.map((p) => ({ id: p.id, label: p.name, diet: p.diet, allergens: safeJsonParse<string[]>(p.allergens_json, []), spendingCapPaise: p.spending_cap_paise })),
    restaurants: restRows.map((r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open === 1 })),
    dishesByRestaurant: byRest,
    userLocation: CITY_CENTROIDS[g.city] ?? { lat: 12.97, lng: 77.59 },
    maxBudgetPaise: body.maxTotalRupees ? rupeesToPaise(body.maxTotalRupees) : null,
    now,
    maxSolutions: 3,
  }));
});

app.post("/api/groups/:token/place", async (c) => {
  const auth = await requireAuth(c, true);
  const limited = await enforceRateLimit(c, { bucketKey: `ord:${auth.user.id}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  const now = getNow(c.env);
  const g = await resolveGroup(c.env.DB, c.req.param("token"), now);
  if (g.host_user_id !== auth.user.id) throw new TwiggyDomainError("FORBIDDEN", "Only the host can place the group order.", "Ask the host.");
  if (g.status === "placed" && g.placed_order_id) {
    const view = await loadGroupView(c.env.DB, c.req.param("token"), now);
    return c.json({ ok: true, orderId: g.placed_order_id, split: view.split }, 200);
  }
  const view = await loadGroupView(c.env.DB, c.req.param("token"), now);
  if (!view.restaurant || view.items.length === 0) throw new TwiggyDomainError("CART_EMPTY", "Group order is empty.", "Add items first.");
  const rest = await c.env.DB.prepare("SELECT * FROM restaurants WHERE id = ?").bind(view.restaurant.id).first<RestaurantRow>();
  if (!rest) throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Restaurant not found.", "Pick a local open restaurant.");
  if (!isSameCity(g.city, rest.city) || !isSameCity(auth.user.city, rest.city)) {
    const localSuggestions = await getLocalOpenSuggestions(c.env.DB, auth.user.city, now);
    throw createOutOfCityError({
      restaurantName: rest.name,
      restaurantId: rest.id,
      restaurantCity: rest.city,
      userCity: auth.user.city,
      localSuggestions,
    });
  }
  if (!isRestaurantOpen({ isOpen: rest.is_open === 1, openHours: rest.open_hours }, now)) {
    throw new TwiggyDomainError("RESTAURANT_CLOSED", "Restaurant is now closed.", "Pick an open restaurant.");
  }
  let maxPrep = 15;
  const orderItems: Array<{ dishId: string; name: string; unitPricePaise: number; qty: number; lineTotalPaise: number; participantName: string }> = [];
  for (const item of view.items) {
    const dRow = await c.env.DB.prepare("SELECT * FROM dishes WHERE id = ?").bind(item.dishId).first<DishRow>();
    const participant = view.participants.find((p) => p.id === item.participantId);
    if (!dRow || !participant) throw new TwiggyDomainError("DISH_NOT_FOUND", "Group item dish missing.", "Remove missing item.");
    const dish = mapDishForGuard(dRow);
    const guard = checkDish({ diet: participant.diet as Diet, allergens: participant.allergens }, dish);
    if (!guard.allowed && guard.code) {
      throw new TwiggyDomainError(guard.code, `${dish.name} blocked for ${participant.name}: ${guard.blockingReasons.join(" ")}`, "Replace blocked item.");
    }
    if (dish.prepMinutes > maxPrep) maxPrep = dish.prepMinutes;
    orderItems.push({ dishId: dish.id, name: dish.name, unitPricePaise: dish.pricePaise, qty: item.quantity, lineTotalPaise: dish.pricePaise * item.quantity, participantName: participant.name });
  }
  const pricing = calculateOrderPricing(orderItems.map((i) => ({ unitPricePaise: i.unitPricePaise, quantity: i.qty })));
  const etaMinutes = calculateEtaMinutes(maxPrep, { lat: rest.lat, lng: rest.lng }, { lat: auth.user.lat, lng: auth.user.lng });
  const schedule = buildOrderSchedule(now, getSpeed(c.env));
  const nextTrans = getNextTransitionAt("PLACED", schedule)?.toISOString() ?? null;
  const orderId = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO orders (id, user_id, restaurant_id, status, subtotal_paise, delivery_fee_paise, packaging_fee_paise, tax_paise, total_paise, delivery_address, delivery_lat, delivery_lng, eta_minutes, delayed_extra_minutes, schedule_json, next_transition_at, created_at, updated_at) VALUES (?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
    ).bind(orderId, auth.user.id, rest.id, pricing.subtotalPaise, pricing.deliveryFeePaise, pricing.packagingFeePaise, pricing.taxPaise, pricing.totalPaise, auth.user.address, auth.user.lat, auth.user.lng, etaMinutes, JSON.stringify(schedule), nextTrans, now.toISOString(), now.toISOString()),
    ...orderItems.map((oi) =>
      c.env.DB.prepare(
        "INSERT INTO order_items (id, order_id, dish_id, dish_name_snapshot, unit_price_paise, quantity, line_total_paise, safety_snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(crypto.randomUUID(), orderId, oi.dishId, oi.name, oi.unitPricePaise, oi.qty, oi.lineTotalPaise, JSON.stringify({ forParticipant: oi.participantName, disclaimer: ALLERGEN_SAFETY_DISCLAIMER })),
    ),
    c.env.DB.prepare("INSERT INTO order_events (id, seq, order_id, status, message, created_at) VALUES (?, 1, ?, 'PLACED', ?, ?)")
      .bind(crypto.randomUUID(), orderId, `Group order placed (${view.title}).`, now.toISOString()),
    c.env.DB.prepare("UPDATE group_orders SET status = 'placed', placed_order_id = ? WHERE id = ?").bind(orderId, g.id),
  ]);
  return c.json({ ok: true, orderId, split: view.split }, 201);
});

app.get("/api/groups/:token/events", async (c) => {
  const limited = await enforceRateLimit(c, { bucketKey: `grp:${clientIp(c)}`, limit: 60, windowSeconds: 60 });
  if (limited) return limited;
  await loadGroupView(c.env.DB, c.req.param("token"), getNow(c.env));
  return new Response('retry: 4000\nevent: group_update\ndata: {"type":"sync"}\n\n', {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
});

// Conversations (strictly user-scoped)
app.get("/api/conversations", async (c) => {
  const auth = await requireAuth(c, false);
  const { results } = await d1ReadWithRetry(() =>
    c.env.DB.prepare("SELECT id, title, fsm_state AS fsmState, updated_at AS updatedAt FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 25").bind(auth.user.id).all(),
  );
  return c.json({ conversations: results });
});

app.get("/api/conversations/:id", async (c) => {
  const auth = await requireAuth(c, false);
  const now = getNow(c.env);
  const conv = await d1ReadWithRetry(() =>
    c.env.DB.prepare("SELECT * FROM conversations WHERE id = ? AND user_id = ?").bind(c.req.param("id"), auth.user.id).first<Record<string, unknown>>(),
  );
  if (!conv) throw new TwiggyDomainError("NOT_FOUND", "Conversation not found.", "Start a new chat.");

  // Revalidate any pending confirmation against current cart version & expiry on the server
  let fsmState = String(conv.fsm_state ?? "browsing");
  let hasPendingConfirmation = Boolean(conv.pending_confirmation_id);
  let awaitingHighValue = conv.pending_needs_high_value === 1;
  let staleConfirmationNotice: string | null = null;
  if (hasPendingConfirmation || fsmState === "awaiting_yes" || fsmState === "awaiting_second_yes") {
    const cart = await viewCart(c.env.DB, auth.user, now);
    const expiresAtMs = conv.pending_preview_expires_at ? new Date(String(conv.pending_preview_expires_at)).getTime() : 0;
    const isExpired = hasPendingConfirmation && expiresAtMs > 0 && expiresAtMs <= now.getTime();
    const cartChanged =
      hasPendingConfirmation &&
      conv.pending_cart_version !== null &&
      Number(conv.pending_cart_version) !== cart.version;
    const cartEmptied = cart.items.length === 0;
    if (isExpired || cartChanged || cartEmptied) {
      fsmState = cartEmptied ? "browsing" : "cart";
      hasPendingConfirmation = false;
      awaitingHighValue = false;
      staleConfirmationNotice = isExpired
        ? "Your previous preview expired. Please request a new preview before confirming."
        : cartChanged
          ? "Your cart changed since your last preview. Please request a new preview before confirming."
          : "Your cart is now empty. Add a dish and request a preview to order.";
      await c.env.DB.prepare(
        "UPDATE conversations SET fsm_state = ?, pending_confirmation_id = NULL, pending_cart_version = NULL, pending_total_paise = NULL, pending_needs_high_value = 0, pending_needs_budget_ack = 0, pending_preview_expires_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
      ).bind(fsmState, now.toISOString(), String(conv.id), auth.user.id).run();
    }
  }

  const { results: msgs } = await d1ReadWithRetry(() =>
    c.env.DB.prepare(
      "SELECT id, role, content, tool_trace_json AS toolTraceJson, fsm_state_snapshot AS fsmState, created_at AS createdAt FROM conversation_messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 50",
    ).bind(String(conv.id)).all<{ id: string; role: string; content: string; toolTraceJson: string; fsmState: string | null; createdAt: string }>(),
  );
  return c.json({
    conversation: {
      id: conv.id,
      title: conv.title,
      fsmState,
      constraints: safeJsonParse<Record<string, unknown>>(String(conv.constraints_json ?? "{}"), {}),
      hasPendingConfirmation,
      awaitingHighValue,
      staleConfirmationNotice,
    },
    messages: msgs.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      toolTrace: safeJsonParse<unknown[]>(m.toolTraceJson, []),
      fsmState: m.fsmState,
      createdAt: m.createdAt,
    })),
  });
});

// Chat forwarded to ONE SQLite-backed ChatDO per conversation (30s CPU!)
app.post("/api/chat", async (c) => {
  const auth = await requireAuth(c, true);
  const perMinLimit = await enforceRateLimit(c, {
    bucketKey: `chat:${auth.user.id}`,
    limit: 100,
    windowSeconds: 60,
  });
  if (perMinLimit) return perMinLimit;

  const dailyLimit = Math.max(1, Number(c.env.DAILY_AI_TURN_LIMIT ?? "40") || 40);
  const dailyCap = await enforceRateLimit(c, {
    bucketKey: `ai_day:${utcDayKey(new Date())}:${auth.user.id}`,
    limit: dailyLimit,
    windowSeconds: 86_400,
    message: `Daily AI limit (${dailyLimit} turns/day) reached. You can continue ordering manually via /browse, /solver, or /group.`,
  });
  if (dailyCap) return dailyCap;

  const body = z
    .object({
      conversationId: z.string().max(80).optional(),
      message: z.string().max(2000).default(""),
      confirmAction: z.enum(["confirm", "cancel"]).optional(),
    })
    .parse(await readJsonLimited(c));

  const convId = body.conversationId ?? crypto.randomUUID();
  const isNew = !body.conversationId;
  const text = body.message.trim() || (body.confirmAction === "confirm" ? "Yes, confirm order." : body.confirmAction === "cancel" ? "Cancel confirmation." : "");
  // Check persistent Workers AI 4006 circuit breaker flag until 00:00 UTC
  let skipWorkersAi = false;
  try {
    const rlNs = getDoNs(c, "RateLimitDO", c.env.RATE_LIMIT_DO);
    const fRes = await rlNs.getByName("rl:wai_circuit:g").fetch(`https://rl.internal/flag?key=wai_4006:${utcDayKey(new Date())}`);
    if (fRes.ok) skipWorkersAi = Boolean(((await fRes.json()) as { active?: boolean }).active);
  } catch { /* non-fatal; ChatDO handles fallback directly */ }
  const chatNs = getDoNs(c, "ChatDO", c.env.CHAT_DO);
  return chatNs.getByName(`chat:${auth.user.id}:${convId}`).fetch("https://chat.internal/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Request-Id": c.get("requestId") },
    body: JSON.stringify({
      origin: new URL(c.req.url).origin,
      user: auth.user,
      convId,
      isNew,
      text,
      confirmAction: body.confirmAction,
      skipWorkersAi,
    }),
  });
});

// REQUIRED CONTRACT: /mcp forwarded to McpDO per user (30s CPU!)
app.all("/mcp", async (c) => {
  const limited = await enforceRateLimit(c, {
    bucketKey: `mcp:${clientIp(c)}`,
    limit: 600,
    windowSeconds: 60,
  });
  if (limited) return limited;

  const bearer = extractBearer(c.req.header("authorization"));
  if (!bearer) {
    const requestId = c.get("requestId");
    return c.json(
      {
        error: {
          ...createErrorPayload(
            "UNAUTHENTICATED",
            "Missing or invalid MCP bearer token.",
            "Call POST /api/eval/token or generate a token in /profile.",
          ),
          requestId,
        },
      },
      401,
      { "WWW-Authenticate": 'Bearer realm="twiggy-mcp"', "X-Request-Id": requestId },
    );
  }
  const shard = await sha256Hex(bearer);
  const mcpNs = getDoNs(c, "McpDO", c.env.MCP_DO);
  const req = new Request(c.req.raw);
  req.headers.set("X-Request-Id", c.get("requestId"));
  return mcpNs.getByName(`mcp:${shard.slice(0, 16)}`).fetch(req);
});

export default {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fetch: (req: Request, env: Env, ctx: any) => app.fetch(req, env, ctx),
  async scheduled(_event: unknown, env: Env) {
    try {
      const now = getNow(env);
      const report = await cleanupExpiredData(env.DB, now);
      console.log(JSON.stringify({ level: "info", msg: "daily_cleanup_complete", ...report }));
    } catch (err) {
      console.error(JSON.stringify({ level: "error", msg: "daily_cleanup_failed", err: err instanceof Error ? err.message : String(err) }));
    }
  },
};
