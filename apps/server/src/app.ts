import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import sensible from "@fastify/sensible";
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  CreateMcpTokenRequestSchema,
  EvalTokenRequestSchema,
  EvalTokenResponseSchema,
  GetMenuInputSchema,
  LoginRequestSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  SignupRequestSchema,
  TwiggyDomainError,
  UpdateCartItemInputSchema,
  UpdateProfileRequestSchema,
  createErrorPayload,
  resolveClock,
} from "@twiggy/core";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import {
  extractBearerToken,
  requireAuthenticatedUser,
} from "./http/auth-hooks.js";
import { TtlCache } from "./lib/cache.js";
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "./lib/csrf.js";
import { createTwiggyMcpHandler } from "./mcp/server.js";
import {
  SESSION_TTL_MS,
  authenticateBearerToken,
  createEvalUserAndToken,
  createMcpToken,
  listMcpTokens,
  loginUser,
  revokeMcpToken,
  revokeSession,
  signupUser,
  updateUserProfile,
  type AnyPgDb,
} from "./services/auth.js";
import {
  addToCartForUser,
  clearCartForUser,
  getMenuForUser,
  searchRestaurantsForUser,
  updateCartItemForUser,
  viewCartForUser,
} from "./services/commerce.js";
import { OrderEventBus, type OrderUpdateEvent } from "./services/event-bus.js";
import {
  cancelOrderForUser,
  delayOrderForUser,
  getOrderEventsSince,
  listOrdersForUser,
  placeOrderForUser,
  previewOrderForUser,
  trackOrderForUser,
  type OrderServiceDeps,
} from "./services/orders.js";
import { startSimulatorLoop } from "./services/simulator.js";

export interface BuildAppOptions {
  config: AppConfig;
  db: AnyPgDb;
  getNow?: () => Date;
  startSimulator?: boolean;
}

function setAuthCookies(
  reply: FastifyReply,
  config: AppConfig,
  sessionToken: string,
  csrfToken: string,
) {
  const isProd = config.NODE_ENV === "production";
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  reply.setCookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    path: "/",
    maxAge: maxAgeSeconds,
  });
  reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false, // Readable by frontend JS for double-submit CSRF header
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

function clearAuthCookies(reply: FastifyReply, config: AppConfig) {
  const isProd = config.NODE_ENV === "production";
  reply.clearCookie(SESSION_COOKIE_NAME, {
    path: "/",
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
  });
  reply.clearCookie(CSRF_COOKIE_NAME, {
    path: "/",
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
  });
}

function toWebRequest(request: FastifyRequest): Request {
  const proto =
    (request.headers["x-forwarded-proto"] as string | undefined) ?? "http";
  const host =
    (request.headers["x-forwarded-host"] as string | undefined) ??
    request.headers.host ??
    "localhost:4000";
  const url = `${proto}://${host}${request.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(request.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body =
    hasBody && request.body !== undefined
      ? JSON.stringify(request.body)
      : undefined;
  return new Request(url, {
    method: request.method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
}

async function sendWebResponse(reply: FastifyReply, webRes: Response) {
  reply.hijack();
  const headers: Record<string, string | string[]> = {};
  webRes.headers.forEach((value, key) => {
    headers[key] = value;
  });
  reply.raw.writeHead(webRes.status, headers);
  if (!webRes.body) {
    reply.raw.end();
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const nodeStream = Readable.fromWeb(webRes.body as any);
  nodeStream.on("error", () => {
    if (!reply.raw.writableEnded) reply.raw.end();
  });
  nodeStream.pipe(reply.raw);
}

export async function buildApp(options: BuildAppOptions) {
  const { config, db } = options;
  const getNow = options.getNow ?? (() => resolveClock(config.SIM_CLOCK_ISO));
  const allowedOrigins = config.APP_ORIGIN.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const startedAt = Date.now();
  const menuCache = new TtlCache<never>(config.MENU_CACHE_TTL_MS, 250);
  const eventBus = new OrderEventBus();

  const orderDeps: OrderServiceDeps = {
    db,
    getNow,
    etaOptions: {
      deliverySpeedKmh: config.DELIVERY_SPEED_KMH,
      roadDistanceFactor: config.ROAD_DISTANCE_FACTOR,
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    menuCache: menuCache as any,
    simulatorSpeedMultiplier: config.SIMULATOR_SPEED_MULTIPLIER,
    eventBus,
  };

  const mcpHandler = createTwiggyMcpHandler(orderDeps);

  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "res.headers['set-cookie']",
          "*.password",
          "*.token",
          "*.confirmationId",
        ],
        censor: "[REDACTED]",
      },
    },
    genReqId: (req) =>
      (req.headers["x-request-id"] as string | undefined) || randomUUID(),
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
  });

  await app.register(sensible);
  await app.register(cookie, { secret: config.COOKIE_SECRET });
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "Last-Event-ID", "MCP-Protocol-Version", "Mcp-Session-Id", "Mcp-Method", "Mcp-Name"],
  });

  await app.register(rateLimit, {
    global: false,
  });

  // Global error handler returning consistent { error: { code, message, nextStep } }
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof TwiggyDomainError) {
      return reply.status(err.httpStatus).send({ error: err.toPayload() });
    }
    if (err instanceof z.ZodError) {
      return reply.status(400).send({
        error: createErrorPayload(
          "VALIDATION_ERROR",
          "Request validation failed.",
          "Fix the highlighted fields and retry.",
          { issues: err.issues },
        ),
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply.status(429).send({
        error: createErrorPayload(
          "RATE_LIMITED",
          "Too many requests. Please slow down.",
          "Retry after a short delay.",
        ),
      });
    }
    request.log.error({ err }, "Unhandled server error");
    return reply.status(500).send({
      error: createErrorPayload(
        "INTERNAL_ERROR",
        "An unexpected server error occurred.",
        "Retry shortly.",
      ),
    });
  });

  // --- Health & Readiness ---
  app.get("/health", async () => ({
    status: "ok",
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    time: getNow().toISOString(),
  }));

  app.get("/ready", async (_request, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return {
        status: "ready",
        cache: menuCache.stats(),
        features: {
          preferenceMemory: config.FEATURE_PREFERENCE_MEMORY,
          liveTrackingSse: config.FEATURE_LIVE_TRACKING_SSE,
          groupOrder: config.FEATURE_GROUP_ORDER,
          mealSolver: config.FEATURE_MEAL_SOLVER,
          safetyReceipt: config.FEATURE_SAFETY_RECEIPT,
          lateRescue: config.FEATURE_LATE_RESCUE,
          hinglish: config.FEATURE_HINGLISH,
          voice: config.FEATURE_VOICE,
          weatherSuggestions: config.FEATURE_WEATHER_SUGGESTIONS,
        },
      };
    } catch {
      return reply.status(503).send({ status: "not_ready" });
    }
  });

  // --- REQUIRED CONTRACT: POST /api/eval/token ---
  app.post(
    "/api/eval/token",
    {
      config: {
        rateLimit: {
          max: config.EVAL_TOKEN_RATE_LIMIT_MAX,
          timeWindow: config.EVAL_TOKEN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const profile = EvalTokenRequestSchema.parse(request.body);
      const { token } = await createEvalUserAndToken(db, profile, getNow());
      const response = EvalTokenResponseSchema.parse({ token });
      return reply.status(200).send(response);
    },
  );

  // --- Auth & Session Routes ---
  app.post(
    "/api/auth/signup",
    { config: { rateLimit: { max: 20, timeWindow: 60_000 } } },
    async (request, reply) => {
      const input = SignupRequestSchema.parse(request.body);
      const result = await signupUser(db, input, getNow());
      setAuthCookies(reply, config, result.sessionToken, result.csrfToken);
      return reply.status(201).send({ user: result.user, csrfToken: result.csrfToken });
    },
  );

  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 25, timeWindow: 60_000 } } },
    async (request, reply) => {
      const input = LoginRequestSchema.parse(request.body);
      const result = await loginUser(db, input, getNow());
      setAuthCookies(reply, config, result.sessionToken, result.csrfToken);
      return reply.send({ user: result.user, csrfToken: result.csrfToken });
    },
  );

  app.post("/api/auth/logout", async (request, reply) => {
    await revokeSession(db, request.cookies?.[SESSION_COOKIE_NAME], getNow());
    clearAuthCookies(reply, config);
    return reply.send({ ok: true });
  });

  app.get("/api/auth/me", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    return {
      user: auth.user,
      csrfToken: request.cookies?.[CSRF_COOKIE_NAME] ?? null,
    };
  });

  // --- Profile ---
  app.get("/api/profile", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    return { user: auth.user };
  });

  app.patch("/api/profile", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const patch = UpdateProfileRequestSchema.parse(request.body);
    const user = await updateUserProfile(db, auth.user.id, patch, getNow());
    return { user };
  });

  // --- MCP Bearer Token Management ---
  app.get("/api/tokens", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const tokens = await listMcpTokens(db, auth.user.id);
    return { tokens };
  });

  app.post("/api/tokens", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const input = CreateMcpTokenRequestSchema.parse(request.body);
    const created = await createMcpToken(
      db,
      auth.user.id,
      input.label,
      input.expiresInDays,
      getNow(),
    );
    return reply.status(201).send(created);
  });

  app.delete("/api/tokens/:id", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const ok = await revokeMcpToken(db, auth.user.id, id, getNow());
    if (!ok) {
      throw new TwiggyDomainError("NOT_FOUND", "Token not found.", "Refresh your token list.");
    }
    return reply.send({ ok: true });
  });

  // --- Commerce REST API ---
  app.get("/api/restaurants", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const q = request.query as Record<string, unknown>;
    const parsed = SearchRestaurantsInputSchema.parse({
      city: q.city || undefined,
      query: q.query || undefined,
      cuisine: q.cuisine || undefined,
      vegOnly: q.vegOnly !== undefined ? q.vegOnly === "true" || q.vegOnly === true : undefined,
      maxPriceRupees: q.maxPriceRupees !== undefined ? Number(q.maxPriceRupees) : undefined,
      minRating: q.minRating !== undefined ? Number(q.minRating) : undefined,
      maxEtaMinutes: q.maxEtaMinutes !== undefined ? Number(q.maxEtaMinutes) : undefined,
      minSpiceLevel: q.minSpiceLevel !== undefined ? Number(q.minSpiceLevel) : undefined,
      maxSpiceLevel: q.maxSpiceLevel !== undefined ? Number(q.maxSpiceLevel) : undefined,
      openOnly: q.openOnly !== undefined ? q.openOnly === "true" || q.openOnly === true : true,
      includeSafeDishesOnly:
        q.includeSafeDishesOnly !== undefined
          ? q.includeSafeDishesOnly === "true" || q.includeSafeDishesOnly === true
          : true,
      page: q.page !== undefined ? Number(q.page) : 1,
      pageSize: q.pageSize !== undefined ? Number(q.pageSize) : 15,
    });
    return searchRestaurantsForUser(orderDeps, auth.user, parsed);
  });

  app.get("/api/restaurants/:id/menu", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const q = request.query as Record<string, unknown>;
    const parsed = GetMenuInputSchema.parse({
      restaurantId: id,
      query: q.query || undefined,
      vegOnly: q.vegOnly !== undefined ? q.vegOnly === "true" || q.vegOnly === true : undefined,
      maxPriceRupees: q.maxPriceRupees !== undefined ? Number(q.maxPriceRupees) : undefined,
      minSpiceLevel: q.minSpiceLevel !== undefined ? Number(q.minSpiceLevel) : undefined,
      maxSpiceLevel: q.maxSpiceLevel !== undefined ? Number(q.maxSpiceLevel) : undefined,
      includeBlocked:
        q.includeBlocked !== undefined
          ? q.includeBlocked === "true" || q.includeBlocked === true
          : true,
      includeDescription:
        q.includeDescription !== undefined
          ? q.includeDescription === "true" || q.includeDescription === true
          : false,
    });
    return getMenuForUser(orderDeps, auth.user, parsed);
  });

  app.get("/api/cart", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    return viewCartForUser(orderDeps, auth.user);
  });

  app.post("/api/cart/items", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const input = AddToCartInputSchema.parse(request.body);
    return addToCartForUser(orderDeps, auth.user, input);
  });

  app.patch("/api/cart/items/:dishId", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const { dishId } = z.object({ dishId: z.string().min(1) }).parse(request.params);
    const body = z.object({ quantity: z.number().int().min(0).max(50) }).parse(request.body);
    const input = UpdateCartItemInputSchema.parse({ dishId, quantity: body.quantity });
    return updateCartItemForUser(orderDeps, auth.user, input);
  });

  app.delete("/api/cart", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    return clearCartForUser(orderDeps, auth.user);
  });

  app.post("/api/orders/preview", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const input = PreviewOrderInputSchema.parse(request.body ?? {});
    return previewOrderForUser(orderDeps, auth.user, input);
  });

  app.post("/api/orders", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const input = PlaceOrderInputSchema.parse(request.body);
    const result = await placeOrderForUser(orderDeps, auth.user, input);
    return reply.status(result.idempotentReplay ? 200 : 201).send(result);
  });

  app.get("/api/orders", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const orders = await listOrdersForUser(orderDeps, auth.user);
    return { orders };
  });

  app.get("/api/orders/:id", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return trackOrderForUser(orderDeps, auth.user, id);
  });

  app.post("/api/orders/:id/cancel", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = CancelOrderInputSchema.omit({ orderId: true }).parse(request.body ?? {});
    return cancelOrderForUser(orderDeps, auth.user, id, body.reason);
  });

  // Demo control for S4 Late Order Rescue (scoped to owning user)
  app.post("/api/orders/:id/demo-delay", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ delayMinutes: z.number().int().min(1).max(120).default(20) })
      .parse(request.body ?? {});
    return delayOrderForUser(orderDeps, auth.user, id, body.delayMinutes);
  });

  // Live SSE endpoint (backed by order_events + OrderEventBus; reconnect via Last-Event-ID)
  app.get("/api/orders/:id/events", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const lastIdRaw =
      (request.headers["last-event-id"] as string | undefined) ??
      (request.query as Record<string, string | undefined>).lastEventId;
    const afterSeq = lastIdRaw && /^\d+$/.test(lastIdRaw) ? Number(lastIdRaw) : 0;

    // Validate ownership before hijacking stream
    const missed = await getOrderEventsSince(db, auth.user.id, id, afterSeq);

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const writeEvent = (ev: OrderUpdateEvent) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`id: ${ev.seq}\nevent: order_update\ndata: ${JSON.stringify(ev)}\n\n`);
    };

    for (const ev of missed) writeEvent(ev);

    const unsubscribe = eventBus.subscribeOrder(id, (ev) => {
      if (ev.userId !== auth.user.id) return;
      writeEvent(ev);
    });
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(": keepalive\n\n");
    }, 15_000);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    request.raw.on("close", cleanup);
    request.raw.on("error", cleanup);
  });

  // --- REQUIRED CONTRACT: /mcp (stateless Streamable HTTP, spec 2026-07-28 + 2025 fallback) ---
  app.all("/mcp", async (request, reply) => {
    const rawToken = extractBearerToken(request.headers.authorization);
    const auth = await authenticateBearerToken(db, rawToken, getNow());
    if (!auth) {
      reply.header("WWW-Authenticate", 'Bearer realm="twiggy-mcp"');
      return reply.status(401).send({
        error: createErrorPayload(
          "UNAUTHENTICATED",
          "Missing, invalid, expired, or revoked MCP bearer token.",
          "Generate a token in the UI or call POST /api/eval/token and send Authorization: Bearer <token>.",
        ),
      });
    }

    const webReq = toWebRequest(request);
    const webRes = await mcpHandler.fetch(webReq, {
      authInfo: {
        token: rawToken!,
        clientId: auth.tokenId,
        scopes: ["mcp"],
        extra: { user: auth.user },
      },
      ...(request.method === "POST" && request.body !== undefined
        ? { parsedBody: request.body }
        : {}),
    });
    await sendWebResponse(reply, webRes);
  });

  const stopSimulator =
    options.startSimulator !== false
      ? startSimulatorLoop(db, eventBus, getNow, 2_000, (err) => {
          app.log.error({ err }, "Order simulator tick failed");
        })
      : () => {};

  app.addHook("onClose", async () => {
    stopSimulator();
    await mcpHandler.close();
  });

  return { app, orderDeps, eventBus, menuCache };
}
