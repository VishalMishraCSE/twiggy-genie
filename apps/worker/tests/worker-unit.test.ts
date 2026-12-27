import { describe, expect, it } from "vitest";
import {
  ensureHighValueWarningText,
  executeAtomicSwapLessSpicy,
  executePreviewOrder,
  executeQuantityEditAndPreview,
  isPreviewOrderRequest,
  parseQuantityEditRequest,
  parseSwapLessSpicyRequest,
} from "../src/agent-actions.js";
import {
  MANUAL_ORDERING_FALLBACK_MESSAGE,
  QUOTA_EXHAUSTED_FALLBACK_MESSAGE,
  buildCompactUiData,
  callGeminiRestFallback,
  computeWorkersAiSkipTtlSeconds,
  isGeminiQuotaError,
  isQuotaSkipActive,
  isWorkersAiQuotaError,
  looksLikePreambleOnly,
  parseRetryAfterMs,
  runWorkersAiAgentLoop,
  stripNullToolArgs,
  stripRawDishIds,
} from "../src/agent-loop.js";
import {
  TARGET_PBKDF2_ITERATIONS,
  hashPassword,
  needsPasswordRehash,
  verifyPassword,
} from "../src/crypto.js";
import { d1ReadWithRetry } from "../src/db.js";
import { createSoftBurstLimiter, safeJsonParse } from "../src/guards.js";

describe("apps/worker crypto (100k PBKDF2 + legacy rehash)", () => {
  it("hashes new passwords at 100,000 iterations and flags weaker hashes for rehash", async () => {
    const h = await hashPassword("SecretPass!123");
    expect(h.startsWith(`pbkdf2$${TARGET_PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(await verifyPassword("SecretPass!123", h)).toBe(true);
    expect(await verifyPassword("WrongPass", h)).toBe(false);
    expect(needsPasswordRehash(h)).toBe(false);
    expect(needsPasswordRehash("pbkdf2$10000$abcd$ef01")).toBe(true);
  });
});

describe("apps/worker agent-loop (final synthesis, preamble recovery, timeout, Gemini fallback)", () => {
  it("reserves final tool-free answer step and never ends on 'let me search'", async () => {
    expect(looksLikePreambleOnly("Let me broaden the search to see other options nearby:")).toBe(true);
    expect(looksLikePreambleOnly("Safe options found: Dosa (₹223). Want to order?")).toBe(false);

    let calls = 0;
    const mockAi = {
      async run(_model: string, payload: { tools?: unknown[] }) {
        calls += 1;
        if (payload.tools && payload.tools.length > 0) {
          // Always tries calling a tool on steps 0..2
          return {
            response: "Let me search again:",
            tool_calls: [{ id: `c_${calls}`, function: { name: "search_restaurants", arguments: "{}" } }],
            usage: { prompt_tokens: 100, completion_tokens: 20 },
          };
        }
        // Reserved tool-free step MUST run!
        return {
          response: "Here are the safe options found: Chaat Hub 1 (South Indian, ~38 min, from ₹223).",
          usage: { prompt_tokens: 120, completion_tokens: 25 },
        };
      },
    };

    const res = await runWorkersAiAgentLoop({
      ai: mockAi,
      modelId: "@cf/zai-org/glm-4.7-flash",
      systemPrompt: "test",
      history: [],
      userText: "spicy veg under 300",
      toolDefs: [{ name: "search_restaurants", description: "search", parameters: { type: "object" } }],
      executeTool: async () => ({ restaurants: [{ id: "R001", name: "Chaat Hub 1", cuisine: "South Indian", estimatedEtaMinutes: 38, minSafePriceRupees: 223 }] }),
      maxToolSteps: 3,
      stepTimeoutMs: 5000,
    });
    expect(res.synthesizedFinal).toBe(true);
    expect(res.reply).toContain("Chaat Hub 1");
    expect(looksLikePreambleOnly(res.reply)).toBe(false);
    expect(calls).toBe(4); // 3 tool steps + 1 reserved final step
  });

  it("aborts stalled AI step on timeout so streams never hang", async () => {
    const stalledAi = {
      run: () => new Promise(() => {}), // never resolves
    };
    await expect(
      runWorkersAiAgentLoop({
        ai: stalledAi,
        modelId: "@cf/zai-org/glm-4.7-flash",
        systemPrompt: "test",
        history: [],
        userText: "hi",
        toolDefs: [],
        executeTool: async () => ({}),
        stepTimeoutMs: 60,
      }),
    ).rejects.toThrow(/TIMEOUT/);
  });

  it("falls back to plain-fetch Gemini REST and exposes manual fallback constant", async () => {
    const fakeFetch: typeof fetch = async (url, init) => {
      expect(String(url)).toContain("generativelanguage.googleapis.com");
      expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("dummy-key");
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Gemini safe reply" }] } }],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 10 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const out = await callGeminiRestFallback({
      apiKey: "dummy-key",
      modelId: "gemini-3.5-flash-lite",
      systemPrompt: "sys",
      history: [],
      userText: "hello",
      fetchFn: fakeFetch,
    });
    expect(out.reply).toBe("Gemini safe reply");
    expect(out.inputTokens).toBe(40);
    expect(MANUAL_ORDERING_FALLBACK_MESSAGE).toContain("Browse");
  });

  it("supports multi-step Gemini tool calling, preserves thoughtSignature, and enforces final tool-free step", async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    let turn = 0;
    const fakeFetch: typeof fetch = async (url, init) => {
      expect(String(url)).toContain("gemini-3.5-flash-lite:generateContent");
      seenBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      turn += 1;
      if (turn === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      functionCall: { name: "search_restaurants", args: { city: "Bengaluru", maxPriceRupees: 300, minSpiceLevel: null } },
                      thoughtSignature: "sig_opaque_123",
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 15 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: "Found Chaat Hub 1 (₹223) matching your constraints." }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 18 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    let toolArgs: Record<string, unknown> = {};
    const out = await callGeminiRestFallback({
      apiKey: "dummy-key",
      modelId: "gemini-3.5-flash-lite",
      systemPrompt: "sys",
      history: [],
      userText: "spicy veg under 300",
      toolDefs: [{ name: "search_restaurants", description: "search", parameters: { type: "object" } }],
      executeTool: async (name, args) => {
        expect(name).toBe("search_restaurants");
        toolArgs = args;
        return { restaurants: [{ id: "R001", name: "Chaat Hub 1" }] };
      },
      fetchFn: fakeFetch,
    });
    expect(out.reply).toContain("Chaat Hub 1");
    expect(out.inputTokens).toBe(130);
    expect(out.outputTokens).toBe(33);
    expect(toolArgs).toEqual({ city: "Bengaluru", maxPriceRupees: 300 });
    const step2Contents = seenBodies[1]?.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    const modelTurn = step2Contents.find((c) => c.role === "model");
    const fnRespTurn = step2Contents.find((c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p));
    expect(modelTurn?.parts[0]?.thoughtSignature).toBe("sig_opaque_123");
    expect(fnRespTurn).toBeDefined();
  });

  it("strips null tool args and sends string content on assistant tool-call turns (Llama 3.3 compat)", async () => {
    expect(
      stripNullToolArgs({ maxPriceRupees: 300, minRating: 0, vegOnly: true, maxEtaMinutes: null, maxSpiceLevel: undefined }),
    ).toEqual({ maxPriceRupees: 300, minRating: 0, vegOnly: true });

    let capturedArgs: Record<string, unknown> = {};
    const capturedMessages: Array<Record<string, unknown>> = [];
    let step = 0;
    const mockAi = {
      async run(_model: string, payload: { messages: Array<Record<string, unknown>> }) {
        step += 1;
        if (step === 2) {
          capturedMessages.push(...payload.messages);
          return { response: "Found spicy veg options.", usage: { prompt_tokens: 10, completion_tokens: 5 } };
        }
        return {
          response: null,
          tool_calls: [
            {
              id: "c1",
              function: {
                name: "search_restaurants",
                arguments: JSON.stringify({ maxPriceRupees: 300, maxEtaMinutes: null, minSpiceLevel: 3 }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        };
      },
    };
    const res = await runWorkersAiAgentLoop({
      ai: mockAi,
      modelId: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      systemPrompt: "sys",
      history: [],
      userText: "spicy veg",
      toolDefs: [{ name: "search_restaurants", description: "s", parameters: { type: "object" } }],
      executeTool: async (_name, args) => {
        capturedArgs = args;
        return { restaurants: [] };
      },
      stepTimeoutMs: 5000,
    });
    expect(res.reply).toBe("Found spicy veg options.");
    expect(capturedArgs).toEqual({ maxPriceRupees: 300, minSpiceLevel: 3 });
    const assistantToolMsg = capturedMessages.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
    expect(assistantToolMsg).toBeDefined();
    expect(typeof assistantToolMsg?.content).toBe("string");
  });
});

describe("d1ReadWithRetry (transient DB error retry)", () => {
  it("retries transient D1 errors and succeeds without retrying permanent ones", async () => {
    let tries = 0;
    const val = await d1ReadWithRetry(async () => {
      tries += 1;
      if (tries < 3) throw new Error("D1_ERROR: database temporarily overloaded");
      return "ok";
    });
    expect(val).toBe("ok");
    expect(tries).toBe(3);

    let permTries = 0;
    await expect(
      d1ReadWithRetry(async () => {
        permTries += 1;
        throw new Error("UNIQUE constraint failed");
      }),
    ).rejects.toThrow(/UNIQUE/);
    expect(permTries).toBe(1);
  });
});

describe("crash-prevention guards (safeJsonParse & bounded soft burst limiter)", () => {
  it("parses valid JSON and safely returns fallback on corrupt DB payloads", () => {
    expect(safeJsonParse<{ a: number }>('{"a":1}', { a: 0 })).toEqual({ a: 1 });
    expect(safeJsonParse<string[]>("{corrupt", [])).toEqual([]);
    expect(safeJsonParse<string[]>(null, ["safe"])).toEqual(["safe"]);
  });

  it("enforces burst limits with retryAfter and strictly caps memory under key-flood attacks", () => {
    const lim = createSoftBurstLimiter({ limit: 2, windowMs: 10_000, maxEntries: 3 });
    expect(lim.check("ip1", 0).allowed).toBe(true);
    expect(lim.check("ip1", 1000).allowed).toBe(true);
    const blocked = lim.check("ip1", 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(8);
    // Reset after window elapses
    expect(lim.check("ip1", 10_001).allowed).toBe(true);
    // Key flood cannot grow memory past maxEntries
    for (let i = 0; i < 50; i += 1) {
      lim.check(`flood-${i}`, 11_000);
    }
    expect(lim.size()).toBe(3);
  });
});

describe("Workers AI 4006 circuit breaker & server-side UI card builder", () => {
  it("detects Workers AI 4006 and expires quota skip after 1h or at 00:00 UTC", () => {
    expect(isWorkersAiQuotaError(new Error("4006: you have used up your daily free allocation of 10,000 neurons"))).toBe(true);
    expect(isWorkersAiQuotaError(new Error("TIMEOUT:ai_step_0:24000ms"))).toBe(false);
    expect(isGeminiQuotaError(new Error("GEMINI_HTTP_429"))).toBe(true);
    expect(isGeminiQuotaError(new Error("GEMINI_HTTP_500"))).toBe(false);
    expect(QUOTA_EXHAUSTED_FALLBACK_MESSAGE).toContain("daily limit");

    // Mid-day: capped at 1 hour (3600s) so rolling resets recover quickly
    const midDayMs = Date.parse("2026-12-27T05:30:00Z");
    expect(computeWorkersAiSkipTtlSeconds(midDayMs)).toBe(3600);
    expect(isQuotaSkipActive(midDayMs + 3600_000, midDayMs + 3599_000)).toBe(true);
    expect(isQuotaSkipActive(midDayMs + 3600_000, midDayMs + 3600_000)).toBe(false);

    // 5 minutes before UTC midnight: expires cleanly at 00:00 UTC (300s, not 3600s)
    const nearMidnightMs = Date.parse("2026-12-27T23:55:00Z");
    expect(computeWorkersAiSkipTtlSeconds(nearMidnightMs)).toBe(300);
    expect(isQuotaSkipActive(nearMidnightMs + 300_000, Date.parse("2026-12-28T00:00:00Z"))).toBe(false);
  });

  it("builds dish and bill_preview cards strictly from tool outputs (never model text)", () => {
    const dishesCard = buildCompactUiData("get_menu", {
      restaurant: { name: "Tadka Cafe 73" },
      dishes: [
        { id: "D001", name: "Kadai Paneer", vegType: "veg", jainFriendly: false, spiceLevel: 3, pricePaise: 27200, etaMinutes: 34, safety: { allowed: true } },
        { id: "D002", name: "Peanut Chikki", vegType: "veg", jainFriendly: false, spiceLevel: 0, pricePaise: 12000, etaMinutes: 20, safety: { allowed: false } },
      ],
    });
    expect(dishesCard?.kind).toBe("dishes");
    if (dishesCard?.kind === "dishes") {
      expect(dishesCard.items).toHaveLength(1); // blocked dish excluded from safe suggestion cards
      expect(dishesCard.items[0]?.name).toBe("Kadai Paneer");
      expect(dishesCard.items[0]?.pricePaise).toBe(27200);
    }

    const billCard = buildCompactUiData("preview_order", {
      restaurant: { name: "Tadka Cafe 73", etaMinutes: 34 },
      status: "needs_high_value_confirmation",
      items: [{ dishId: "D001", name: "Kadai Paneer", vegType: "veg", jainFriendly: false, spiceLevel: 3, quantity: 8, lineTotalPaise: 217600 }],
      pricing: { subtotalPaise: 217600, deliveryFeePaise: 0, packagingFeePaise: 1000, taxPaise: 10930, totalPaise: 229530, needsHighValueConfirmation: true },
    });
    expect(billCard?.kind).toBe("bill_preview");
    if (billCard?.kind === "bill_preview") {
      expect(billCard.pricing.needsHighValueConfirmation).toBe(true);
      expect(billCard.pricing.totalPaise).toBe(229530);
    }

    const nestedPlaced = buildCompactUiData("place_order", {
      order: { id: "ord-1", restaurantName: "Tadka Cafe 73", status: "PLACED", totalPaise: 32610, etaMinutes: 48, canCancel: true },
    });
    expect(nestedPlaced).toEqual({
      kind: "order_status",
      orderId: "ord-1",
      restaurantName: "Tadka Cafe 73",
      status: "PLACED",
      totalPaise: 32610,
      etaMinutes: 48,
      canCancel: true,
    });

    const flatPlaced = buildCompactUiData("place_order", {
      id: "ord-2", restaurantName: "Chaat Hub 1", status: "PLACED", totalPaise: 22300, etaMinutes: 32, canCancel: true,
    });
    expect(flatPlaced?.kind).toBe("order_status");
    if (flatPlaced?.kind === "order_status") expect(flatPlaced.orderId).toBe("ord-2");

    const cancelledCard = buildCompactUiData("cancel_order", {
      id: "ord-1", restaurantName: "Tadka Cafe 73", status: "CANCELLED", totalPaise: 32610, etaMinutes: 48, canCancel: false,
    });
    expect(cancelledCard).toMatchObject({ kind: "order_status", orderId: "ord-1", status: "CANCELLED", canCancel: false });
  });

  it("retries Gemini 429 respecting Retry-After (<20s), emits waiting message, and never repeats cart/order writes", async () => {
    expect(parseRetryAfterMs("3")).toBe(3000);
    expect(parseRetryAfterMs("invalid")).toBeNull();
    const slept: number[] = [];
    const waitedNotices: number[] = [];
    let writeCount = 0;
    let calls = 0;
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({
          candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "add_to_cart", args: { dishId: "D0001", quantity: 1 } } }] } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (calls === 2) {
        // 429 right AFTER add_to_cart executed — retry MUST only repeat LLM synthesis, NOT add_to_cart!
        return new Response("rate limited", { status: 429, headers: { "Retry-After": "3" } });
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { role: "model", parts: [{ text: "Added Mysore Masala Dosa." }] } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const out = await callGeminiRestFallback({
      apiKey: "dummy-key",
      systemPrompt: "sys",
      history: [],
      userText: "add D0001",
      toolDefs: [{ name: "add_to_cart", description: "add", parameters: { type: "object" } }],
      executeTool: async (name) => {
        if (name === "add_to_cart") writeCount += 1;
        return { items: [{ dishId: "D0001", quantity: 1 }] };
      },
      fetchFn: fakeFetch,
      sleepFn: async (ms) => { slept.push(ms); },
      onRetryWait: ({ waitMs }) => { waitedNotices.push(waitMs); },
    });
    expect(out.reply).toBe("Added Mysore Masala Dosa.");
    expect(writeCount).toBe(1);
    expect(slept).toEqual([3000]);
    expect(waitedNotices).toEqual([3000]);

    // Refuse Retry-After exceeding <20s total cap without sleeping 120s
    const sleptLong: number[] = [];
    await expect(callGeminiRestFallback({
      apiKey: "dummy-key",
      systemPrompt: "sys",
      history: [],
      userText: "hi",
      fetchFn: async () => new Response("rate limited", { status: 429, headers: { "Retry-After": "120" } }),
      sleepFn: async (ms) => { sleptLong.push(ms); },
    })).rejects.toThrow("GEMINI_HTTP_429");
    expect(sleptLong).toEqual([]);
  });
});

describe("atomic dish swap in code (add replacement before removing old dish)", () => {
  it("adds safe less spicy replacement strictly before removing old item, then previews", async () => {
    expect(parseSwapLessSpicyRequest("swap the paneer for something less spicy")).toEqual({
      isSwap: true,
      targetHint: "paneer",
    });
    const order: string[] = [];
    const out = await executeAtomicSwapLessSpicy(async (tool, args) => {
      order.push(`${tool}:${JSON.stringify(args)}`);
      if (tool === "view_cart") {
        return { ok: true, data: { restaurant: { id: "R073", name: "Tadka Cafe 73" }, items: [{ dishId: "D1801", name: "Aloo Paratha", quantity: 1, spiceLevel: 2 }] } };
      }
      if (tool === "get_menu") {
        return { ok: true, data: { dishes: [{ id: "D1802", name: "Dal Khichdi", spiceLevel: 1, rating: 4.5, safety: { allowed: true } }] } };
      }
      if (tool === "add_to_cart") return { ok: true, data: { items: [{ dishId: "D1801" }, { dishId: "D1802" }] } };
      if (tool === "update_cart_item") return { ok: true, data: { items: [{ dishId: "D1802" }] } };
      if (tool === "preview_order") return { ok: true, data: { status: "ready_to_place", confirmationId: "c1", pricing: { totalPaise: 24000 } } };
      return { ok: false, data: {} };
    }, null);
    expect(out.swapped).toBe(true);
    expect(out.reply).toContain("Dal Khichdi");
    expect(out.reply).not.toMatch(/\bD\d{4}\b/);
    const addIdx = order.findIndex((s) => s.startsWith("add_to_cart:"));
    const remIdx = order.findIndex((s) => s.startsWith("update_cart_item:"));
    expect(addIdx).toBeGreaterThan(-1);
    expect(remIdx).toBeGreaterThan(addIdx);
  });

  it("keeps cart untouched when no safe milder replacement exists or add_to_cart fails", async () => {
    const ops1: string[] = [];
    const none = await executeAtomicSwapLessSpicy(async (tool) => {
      ops1.push(tool);
      if (tool === "view_cart") return { ok: true, data: { restaurant: { id: "R073", name: "Tadka Cafe 73" }, items: [{ dishId: "D1801", name: "Aloo Paratha", quantity: 1, spiceLevel: 2 }] } };
      if (tool === "get_menu") return { ok: true, data: { dishes: [{ id: "D1809", name: "Peanut Salad", spiceLevel: 0, safety: { allowed: false } }] } };
      return { ok: true, data: {} };
    }, null);
    expect(none.swapped).toBe(false);
    expect(none.reply).toContain("unchanged");
    expect(ops1).not.toContain("update_cart_item");

    const ops2: string[] = [];
    const addFail = await executeAtomicSwapLessSpicy(async (tool) => {
      ops2.push(tool);
      if (tool === "view_cart") return { ok: true, data: { restaurant: { id: "R073", name: "Tadka Cafe 73" }, items: [{ dishId: "D1801", name: "Aloo Paratha", quantity: 1, spiceLevel: 2 }] } };
      if (tool === "get_menu") return { ok: true, data: { dishes: [{ id: "D1802", name: "Dal Khichdi", spiceLevel: 1, rating: 4.5, safety: { allowed: true } }] } };
      if (tool === "add_to_cart") return { ok: false, data: { code: "ALLERGEN_BLOCKED", message: "blocked" } };
      return { ok: true, data: {} };
    }, null);
    expect(addFail.swapped).toBe(false);
    expect(ops2).not.toContain("update_cart_item");
  });
});

describe("quantity edit and re-preview ('yes but make it two')", () => {
  it("updates cart qty and calls preview_order again without ever calling place_order", async () => {
    expect(parseQuantityEditRequest("yes but make it two")).toEqual({
      isQtyEdit: true,
      quantity: 2,
      isDouble: false,
    });
    expect(parseQuantityEditRequest("double it")).toEqual({
      isQtyEdit: true,
      quantity: null,
      isDouble: true,
    });
    const toolsCalled: string[] = [];
    let updatedQty = 0;
    const out = await executeQuantityEditAndPreview(async (tool, args) => {
      toolsCalled.push(tool);
      if (tool === "view_cart") return { ok: true, data: { items: [{ dishId: "D0001", name: "Mysore Masala Dosa", quantity: 1 }] } };
      if (tool === "update_cart_item") {
        updatedQty = Number(args.quantity);
        return { ok: true, data: { items: [{ dishId: "D0001", quantity: updatedQty }] } };
      }
      if (tool === "preview_order") {
        return { ok: true, data: { status: "ready_to_place", confirmationId: "c2", pricing: { totalPaise: 73080 } } };
      }
      return { ok: false, data: {} };
    }, { quantity: 2, isDouble: false });

    expect(out.handled).toBe(true);
    expect(updatedQty).toBe(2);
    expect(toolsCalled).toEqual(["view_cart", "update_cart_item", "preview_order"]);
    expect(toolsCalled).not.toContain("place_order");
    expect(out.reply).toContain("₹730.80");
    expect(out.reply).not.toMatch(/\bD\d{4}\b/);
  });

  it("defers when cart is empty so Genie asks which dish", async () => {
    const out = await executeQuantityEditAndPreview(async () => ({ ok: true, data: { items: [] } }), { quantity: 2, isDouble: false });
    expect(out.handled).toBe(false);
  });
});

describe("deterministic preview_order & high-value > ₹2,000 warning text", () => {
  it("always calls preview_order and explicitly states two confirmations are needed above ₹2,000", async () => {
    expect(isPreviewOrderRequest("preview my order")).toBe(true);
    expect(isPreviewOrderRequest("show bill")).toBe(true);
    expect(isPreviewOrderRequest("add dosa and preview")).toBe(false);

    const called: string[] = [];
    const out = await executePreviewOrder(async (tool) => {
      called.push(tool);
      return {
        ok: true,
        data: {
          status: "needs_high_value_confirmation",
          restaurant: { name: "Sweet House 6", etaMinutes: 35 },
          pricing: { totalPaise: 227850, needsHighValueConfirmation: true },
        },
      };
    });
    expect(called).toEqual(["preview_order"]);
    expect(out.reply).toMatch(/two separate confirmations/i);
    expect(out.reply).toContain("₹2,278.50");

    // Also appends warning if an LLM reply omits it
    expect(ensureHighValueWarningText("Preview ready.", 227850, true)).toMatch(/two separate confirmations/i);
    expect(ensureHighValueWarningText("Total ₹500.", 50000, false)).toBe("Total ₹500.");

    // Surfaces local options on OUT_OF_CITY preview failure
    const outCity = await executePreviewOrder(async () => ({
      ok: false,
      data: {
        code: "OUT_OF_CITY",
        message: "Chaat Hub 1 is in Bengaluru, outside your delivery city (Mumbai).",
        nextStep: "Try open options in Mumbai instead: Spice Villa (North Indian).",
      },
    }));
    expect(outCity.reply).toContain("outside your delivery city (Mumbai)");
    expect(outCity.reply).toContain("Spice Villa");
  });
});

describe("stripRawDishIds", () => {
  it("removes raw D0001-style dish IDs without damaging names, prices, or punctuation", () => {
    expect(
      stripRawDishIds("Try Mysore Masala Dosa (D2707, ₹272), Aloo Paratha (D2710), or Idli [D2714]."),
    ).toBe("Try Mysore Masala Dosa (₹272), Aloo Paratha, or Idli.");
    expect(stripRawDishIds("Added Dal Tadka — D0042 for ₹180.")).toBe("Added Dal Tadka for ₹180.");
    expect(stripRawDishIds("No raw IDs here: ₹1,995.00 from Tadka Cafe 73.")).toBe(
      "No raw IDs here: ₹1,995.00 from Tadka Cafe 73.",
    );
  });
});
