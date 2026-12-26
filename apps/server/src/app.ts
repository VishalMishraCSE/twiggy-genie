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
  DietSchema,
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
  buildSafetyReceiptLine,
  calculateEtaMinutes,
  createErrorPayload,
  resolveClock,
  rupeesToPaise,
  solveGroupMeal,
} from "@twiggy/core";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { runGenieTurn } from "./agent/genie.js";
import type { ConversationConstraints } from "./agent/constraints.js";
import {
  createInitialGateState,
  type ConversationGateState,
  type GenieFsmState,
} from "./agent/state-machine.js";
import type { AppConfig } from "./config.js";
import * as schema from "./db/schema.js";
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
import {
  addGroupOrderItem,
  createGroupOrder,
  feedAllGroup,
  getGroupOrderView,
  groupEventBus,
  joinGroupOrder,
  placeGroupOrderAsHost,
} from "./services/group.js";
import { getUsualOrdersForUser } from "./services/preferences.js";
import { getContextualSuggestions } from "./services/suggestions.js";
import { startSimulatorLoop } from "./services/simulator.js";

import { sql } from "drizzle-orm";
export interface BuildAppOptions {
  config: AppConfig;
  db: AnyPgDb;
  getNow?: () => Date;
  startSimulator?: boolean;
  genieMcpBaseUrl?: string;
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

  // --- Conversations & Genie Streaming Chat (G1, strictly MCP-client-only) ---
  app.get("/api/conversations", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const list = await db
      .select({
        id: schema.conversations.id,
        title: schema.conversations.title,
        fsmState: schema.conversations.fsmState,
        updatedAt: schema.conversations.updatedAt,
      })
      .from(schema.conversations)
      .where(eq(schema.conversations.userId, auth.user.id))
      .orderBy(desc(schema.conversations.updatedAt))
      .limit(25);
    return { conversations: list };
  });

  app.get("/api/conversations/:id", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const [conv] = await db
      .select()
      .from(schema.conversations)
      .where(and(eq(schema.conversations.id, id), eq(schema.conversations.userId, auth.user.id)))
      .limit(1);
    if (!conv) {
      throw new TwiggyDomainError("NOT_FOUND", "Conversation not found.", "Start a new chat.");
    }
    const messages = await db
      .select()
      .from(schema.conversationMessages)
      .where(eq(schema.conversationMessages.conversationId, conv.id))
      .orderBy(asc(schema.conversationMessages.createdAt));
    return {
      conversation: {
        id: conv.id,
        title: conv.title,
        fsmState: conv.fsmState,
        constraints: conv.constraintsJson,
        pendingNeedsHighValue: conv.pendingNeedsHighValue,
        pendingNeedsBudgetAck: conv.pendingNeedsBudgetAck,
        hasPendingConfirmation: Boolean(conv.pendingConfirmationId),
      },
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolTrace: m.toolTraceJson,
        fsmState: m.fsmStateSnapshot,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  });

  app.post("/api/chat", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const body = z
      .object({
        conversationId: z.string().uuid().optional(),
        message: z.string().max(2000).default(""),
        confirmAction: z.enum(["confirm", "cancel"]).optional(),
      })
      .parse(request.body);

    const userText =
      body.message.trim() ||
      (body.confirmAction === "confirm"
        ? "Yes, confirm order."
        : body.confirmAction === "cancel"
          ? "Cancel confirmation."
          : "");
    if (!userText) {
      throw new TwiggyDomainError(
        "VALIDATION_ERROR",
        "Message cannot be empty.",
        "Enter what you'd like to eat.",
      );
    }

    const now = getNow();
    let conv: typeof schema.conversations.$inferSelect | undefined;
    if (body.conversationId) {
      [conv] = await db
        .select()
        .from(schema.conversations)
        .where(
          and(
            eq(schema.conversations.id, body.conversationId),
            eq(schema.conversations.userId, auth.user.id),
          ),
        )
        .limit(1);
      if (!conv) {
        throw new TwiggyDomainError("NOT_FOUND", "Conversation not found.", "Start a new chat.");
      }
    } else {
      const initial = createInitialGateState();
      [conv] = await db
        .insert(schema.conversations)
        .values({
          userId: auth.user.id,
          title: userText.slice(0, 60),
          fsmState: initial.fsmState,
          constraintsJson: {},
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    }

    const historyRows = await db
      .select({
        role: schema.conversationMessages.role,
        content: schema.conversationMessages.content,
      })
      .from(schema.conversationMessages)
      .where(eq(schema.conversationMessages.conversationId, conv!.id))
      .orderBy(asc(schema.conversationMessages.createdAt));

    const history = historyRows
      .filter((r): r is { role: "user" | "assistant"; content: string } => r.role === "user" || r.role === "assistant")
      .slice(-12);

    await db.insert(schema.conversationMessages).values({
      conversationId: conv!.id,
      role: "user",
      content: userText,
      toolTraceJson: [],
      fsmStateSnapshot: conv!.fsmState,
      createdAt: now,
    });

    // If caller sent a bearer token, forward it directly to /mcp.
    // If cookie-authenticated, mint a short-lived hashed MCP token scoped to auth.user.id and revoke in finally!
    let bearerToken = auth.via === "bearer" ? extractBearerToken(request.headers.authorization) : undefined;
    let tempTokenId: string | undefined;
    if (!bearerToken) {
      const minted = await createMcpToken(db, auth.user.id, "genie-ephemeral", 1, now);
      bearerToken = minted.token;
      tempTokenId = minted.id;
    }

    const mcpBase =
      options.genieMcpBaseUrl ??
      config.GENIE_MCP_BASE_URL ??
      `http://127.0.0.1:${config.PORT}`;
    const mcpUrl = `${mcpBase.replace(/\/$/, "")}/mcp`;

    const gateState: ConversationGateState = {
      fsmState: conv!.fsmState as GenieFsmState,
      pendingConfirmationId: conv!.pendingConfirmationId,
      pendingCartVersion: conv!.pendingCartVersion,
      pendingTotalPaise: conv!.pendingTotalPaise,
      pendingNeedsHighValue: conv!.pendingNeedsHighValue,
      pendingNeedsBudgetAck: conv!.pendingNeedsBudgetAck,
      pendingPreviewExpiresAt: conv!.pendingPreviewExpiresAt,
    };

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const writeSse = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeSse("conversation", { conversationId: conv!.id });

    try {
      const result = await runGenieTurn({
        user: auth.user,
        userMessage: userText,
        confirmAction: body.confirmAction,
        history,
        gateState,
        constraints: conv!.constraintsJson as Partial<ConversationConstraints>,
        mcpUrl,
        bearerToken,
        config,
        now,
        onEvent: (ev) => writeSse(ev.type, ev),
      });

      await db
        .update(schema.conversations)
        .set({
          fsmState: result.nextGateState.fsmState,
          constraintsJson: result.nextConstraints as unknown as Record<string, unknown>,
          pendingConfirmationId: result.nextGateState.pendingConfirmationId,
          pendingCartVersion: result.nextGateState.pendingCartVersion,
          pendingTotalPaise: result.nextGateState.pendingTotalPaise,
          pendingNeedsHighValue: result.nextGateState.pendingNeedsHighValue,
          pendingNeedsBudgetAck: result.nextGateState.pendingNeedsBudgetAck,
          pendingPreviewExpiresAt: result.nextGateState.pendingPreviewExpiresAt,
          updatedAt: getNow(),
        })
        .where(eq(schema.conversations.id, conv!.id));

      await db.insert(schema.conversationMessages).values({
        conversationId: conv!.id,
        role: "assistant",
        content: result.reply,
        toolTraceJson: result.toolTrace as unknown as Array<Record<string, unknown>>,
        fsmStateSnapshot: result.nextGateState.fsmState,
        createdAt: getNow(),
      });
    } catch (err) {
      request.log.error({ err }, "Genie chat stream failed");
      writeSse("error", {
        message: err instanceof Error ? err.message : "Genie failed to respond.",
      });
    } finally {
      if (tempTokenId) {
        await revokeMcpToken(db, auth.user.id, tempTokenId, getNow()).catch(() => {});
      }
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    }
  });

  // --- G2: Preference Memory ("your usual from X?") ---
  app.get("/api/preferences/usuals", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const usuals = await getUsualOrdersForUser(db, auth.user, getNow());
    return { usuals };
  });

  // --- S2: Deterministic Meal Solver ---
  app.post("/api/solver", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const body = z
      .object({
        maxBudgetRupees: z.number().finite().positive().nullable().optional(),
        maxEtaMinutes: z.number().int().min(10).max(180).nullable().optional(),
        diners: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(60),
              diet: DietSchema,
              allergens: z.array(z.string()).default([]),
              spendingCapRupees: z.number().finite().positive().nullable().optional(),
            }),
          )
          .min(1)
          .max(12),
      })
      .parse(request.body);

    const restaurants = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.city, auth.user.city));
    const restIds = restaurants.map((r) => r.id);
    const dishRows =
      restIds.length > 0
        ? await db.select().from(schema.dishes).where(inArray(schema.dishes.restaurantId, restIds))
        : [];
    const byRest = new Map<string, typeof dishRows>();
    for (const d of dishRows) {
      const list = byRest.get(d.restaurantId) ?? [];
      list.push(d);
      byRest.set(d.restaurantId, list);
    }

    return solveGroupMeal({
      diners: body.diners.map((d, idx) => ({
        id: `d-${idx + 1}`,
        label: d.label,
        diet: d.diet,
        allergens: d.allergens,
        spendingCapPaise:
          d.spendingCapRupees !== undefined && d.spendingCapRupees !== null
            ? rupeesToPaise(d.spendingCapRupees)
            : null,
      })),
      restaurants,
      dishesByRestaurant: byRest,
      userLocation: { lat: auth.user.lat, lng: auth.user.lng },
      maxBudgetPaise:
        body.maxBudgetRupees !== undefined && body.maxBudgetRupees !== null
          ? rupeesToPaise(body.maxBudgetRupees)
          : null,
      maxEtaMinutes: body.maxEtaMinutes ?? null,
      now: getNow(),
      etaOptions: orderDeps.etaOptions,
      maxSolutions: 3,
    });
  });

  // --- S3: Safety Receipt & "Why not this dish?" ---
  app.get("/api/cart/safety-receipt", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const cart = await viewCartForUser(orderDeps, auth.user);
    if (!cart.restaurant || cart.items.length === 0) {
      return { lines: [], disclaimer: "Based on the restaurant's listed ingredients; cross-contamination cannot be ruled out." };
    }
    const [rest] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, cart.restaurant.id))
      .limit(1);
    const dishIds = cart.items.map((i) => i.dishId);
    const dishRows = await db.select().from(schema.dishes).where(inArray(schema.dishes.id, dishIds));
    const dishMap = new Map(dishRows.map((d) => [d.id, d]));

    const lines = cart.items
      .map((item) => {
        const dish = dishMap.get(item.dishId);
        if (!dish || !rest) return null;
        return buildSafetyReceiptLine({
          user: auth.user,
          dish,
          restaurant: rest,
          quantity: item.quantity,
          etaMinutes: cart.restaurant!.etaMinutes ?? 0,
          orderTotalPaise: cart.pricing.totalPaise,
          now: getNow(),
        });
      })
      .filter(Boolean);

    return {
      restaurantName: cart.restaurant.name,
      totalPaise: cart.pricing.totalPaise,
      lines,
      disclaimer: "Based on the restaurant's listed ingredients; cross-contamination cannot be ruled out.",
    };
  });

  app.get("/api/dishes/:dishId/why-not", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    const { dishId } = z.object({ dishId: z.string().min(1) }).parse(request.params);
    const [dish] = await db.select().from(schema.dishes).where(eq(schema.dishes.id, dishId)).limit(1);
    if (!dish) {
      throw new TwiggyDomainError("DISH_NOT_FOUND", `Dish "${dishId}" not found.`, "Check the dish ID.");
    }
    const [rest] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, dish.restaurantId))
      .limit(1);
    if (!rest) {
      throw new TwiggyDomainError("RESTAURANT_NOT_FOUND", "Restaurant not found.", "Try another dish.");
    }
    const etaMinutes = calculateEtaMinutes(
      dish.prepMinutes,
      { lat: rest.lat, lng: rest.lng },
      { lat: auth.user.lat, lng: auth.user.lng },
      orderDeps.etaOptions,
    );
    return buildSafetyReceiptLine({
      user: auth.user,
      dish,
      restaurant: rest,
      quantity: 1,
      etaMinutes,
      orderTotalPaise: dish.pricePaise,
      now: getNow(),
    });
  });

  // --- Bonus: Time-of-day & Open-Meteo Weather Suggestions (fails silently) ---
  app.get("/api/suggestions", async (request) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins, false);
    return getContextualSuggestions(auth.user.city, getNow());
  });

  // --- S1: Safe Group Order (expiring share link, guest-level guardrails, exact paise split) ---
  app.post("/api/groups", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const body = z
      .object({
        title: z.string().trim().max(80).optional(),
        expiresInMinutes: z.number().int().min(5).max(240).optional(),
      })
      .parse(request.body ?? {});
    const created = await createGroupOrder(db, auth.user, body, getNow());
    return reply.status(201).send(created);
  });

  app.get("/api/groups/:token", async (request) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    return getGroupOrderView(db, token, getNow());
  });

  app.post("/api/groups/:token/participants", async (request, reply) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(60),
        diet: DietSchema,
        allergens: z.array(z.string()).default([]),
        spendingCapRupees: z.number().finite().positive().nullable().optional(),
      })
      .parse(request.body);
    const res = await joinGroupOrder(db, token, body, getNow());
    return reply.status(201).send(res);
  });

  app.post("/api/groups/:token/items", async (request) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    const body = z
      .object({
        participantId: z.string().uuid(),
        dishId: z.string().min(1),
        quantity: z.number().int().min(1).max(20).default(1),
      })
      .parse(request.body);
    return addGroupOrderItem(db, token, body, getNow());
  });

  app.post("/api/groups/:token/feed-all", async (request) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    const body = z
      .object({
        maxTotalRupees: z.number().finite().positive().optional(),
        maxEtaMinutes: z.number().int().min(10).max(180).optional(),
      })
      .parse(request.body ?? {});
    return feedAllGroup(db, token, body, getNow());
  });

  app.post("/api/groups/:token/place", async (request, reply) => {
    const auth = await requireAuthenticatedUser(db, request, getNow(), allowedOrigins);
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    const body = z
      .object({ acknowledgeHighValue: z.boolean().default(false) })
      .parse(request.body ?? {});
    const placed = await placeGroupOrderAsHost(
      orderDeps,
      auth.user,
      token,
      body.acknowledgeHighValue,
    );
    return reply.status(201).send(placed);
  });

  app.get("/api/groups/:token/events", async (request, reply) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(request.params);
    const view = await getGroupOrderView(db, token, getNow());
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const listener = (ev: unknown) => {
      if (!reply.raw.writableEnded) {
        reply.raw.write(`event: group_update\ndata: ${JSON.stringify(ev)}\n\n`);
      }
    };
    groupEventBus.on(`group:${view.groupId}`, listener);
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(": keepalive\n\n");
    }, 15_000);
    heartbeat.unref?.();
    const cleanup = () => {
      clearInterval(heartbeat);
      groupEventBus.off(`group:${view.groupId}`, listener);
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
