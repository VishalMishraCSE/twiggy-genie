export interface StaticToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface RawToolCall {
  id?: string;
  name?: string;
  arguments?: unknown;
  function?: { name?: string; arguments?: unknown };
}

export const MAX_TOOL_STEPS = 3; // Steps 0..2 may call tools; step 3 is ALWAYS reserved for final text!
export const MAX_TOOL_CALLS_PER_TURN = 8;
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const MANUAL_ORDERING_FALLBACK_MESSAGE =
  "AI assistants are currently unavailable. You can keep ordering manually via Browse, Meal Solver, or Group Order — every allergen, diet, budget, and confirmation check remains enforced in code.";

export const QUOTA_EXHAUSTED_FALLBACK_MESSAGE =
  "AI assistants have reached their daily limit. You can keep ordering manually via Browse, Meal Solver, or Group Order — every allergen, diet, budget, and confirmation check remains active.";

export const WORKERS_AI_SKIP_MAX_SECONDS = 3600; // Re-probe after at most 1h, or at 00:00 UTC (whichever is sooner)

export function secondsUntilNextUtcMidnight(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMidnight - nowMs) / 1000));
}

export function computeWorkersAiSkipTtlSeconds(nowMs = Date.now()): number {
  return Math.min(WORKERS_AI_SKIP_MAX_SECONDS, secondsUntilNextUtcMidnight(nowMs));
}

export function isQuotaSkipActive(skipUntilMs: number, nowMs = Date.now()): boolean {
  return skipUntilMs > nowMs;
}

export function isWorkersAiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b4006\b|daily free allocation|10,000 neurons/i.test(msg);
}

export const MAX_GEMINI_RETRY_WAIT_MS = 18_000; // Strictly under 20s total wait across 429 retries

export function parseRetryAfterMs(headerVal: string | null, nowMs = Date.now()): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const ms = Math.round(Number(trimmed) * 1000);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - nowMs;
    return delta > 0 ? delta : null;
  }
  return null;
}

export function isGeminiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /GEMINI_HTTP_429|RESOURCE_EXHAUSTED|quota/i.test(msg);
}

export type UiCardPayload =
  | {
      kind: "dishes";
      restaurantName: string;
      etaMinutes?: number | null;
      items: Array<{
        dishId: string;
        name: string;
        vegType: string;
        jainFriendly: boolean;
        spiceLevel: number;
        pricePaise: number;
        etaMinutes: number;
        allowed: boolean;
        blockingCode: string | null;
        blockingReason: string | null;
      }>;
    }
  | {
      kind: "restaurants";
      items: Array<{
        id: string;
        name: string;
        cuisine: string;
        rating: number;
        estimatedEtaMinutes: number;
        safeDishCount: number;
        minSafePricePaise: number;
      }>;
    }
  | {
      kind: "bill_preview";
      restaurantName: string;
      status: string;
      etaMinutes?: number | null;
      items: Array<{
        dishId: string;
        name: string;
        vegType: string;
        jainFriendly: boolean;
        spiceLevel: number;
        quantity: number;
        lineTotalPaise: number;
      }>;
      pricing: {
        subtotalPaise: number;
        deliveryFeePaise: number;
        packagingFeePaise: number;
        taxPaise: number;
        totalPaise: number;
        needsHighValueConfirmation: boolean;
      };
    }
  | {
      kind: "order_status";
      orderId: string;
      restaurantName: string;
      status: string;
      totalPaise: number;
      etaMinutes: number;
      canCancel: boolean;
    };

/**
 * Builds structured UI card payloads strictly on the server from MCP tool results.
 * Never parses or trusts model-generated text for prices, names, or safety badges.
 */
export function buildCompactUiData(
  toolName: string,
  data: Record<string, unknown> | null,
): UiCardPayload | null {
  if (!data) return null;
  if (toolName === "get_menu" && Array.isArray(data.dishes)) {
    const rest = (data.restaurant ?? {}) as Record<string, unknown>;
    const allowedDishes = (data.dishes as Array<Record<string, unknown>>)
      .filter((d) => (d.safety as { allowed?: boolean } | undefined)?.allowed === true)
      .slice(0, 6);
    if (allowedDishes.length === 0) return null;
    return {
      kind: "dishes",
      restaurantName: String(rest.name ?? "Menu"),
      etaMinutes: null,
      items: allowedDishes.map((d) => ({
        dishId: String(d.id ?? ""),
        name: String(d.name ?? ""),
        vegType: String(d.vegType ?? "veg"),
        jainFriendly: Boolean(d.jainFriendly),
        spiceLevel: Number(d.spiceLevel ?? 0),
        pricePaise: Number(d.pricePaise ?? Math.round(Number(d.priceRupees ?? 0) * 100)),
        etaMinutes: Number(d.etaMinutes ?? 30),
        allowed: true,
        blockingCode: null,
        blockingReason: null,
      })),
    };
  }
  if (toolName === "search_restaurants" && Array.isArray(data.restaurants)) {
    const list = (data.restaurants as Array<Record<string, unknown>>).slice(0, 4);
    if (list.length === 0) return null;
    return {
      kind: "restaurants",
      items: list.map((r) => ({
        id: String(r.id ?? ""),
        name: String(r.name ?? ""),
        cuisine: String(r.cuisine ?? ""),
        rating: Number(r.rating ?? 0),
        estimatedEtaMinutes: Number(r.estimatedEtaMinutes ?? 30),
        safeDishCount: Number(r.safeDishCount ?? 0),
        minSafePricePaise: Number(r.minSafePricePaise ?? Math.round(Number(r.minSafePriceRupees ?? 0) * 100)),
      })),
    };
  }
  if (toolName === "preview_order" && data.pricing && Array.isArray(data.items)) {
    const rest = (data.restaurant ?? {}) as Record<string, unknown>;
    const pricing = data.pricing as Record<string, unknown>;
    return {
      kind: "bill_preview",
      restaurantName: String(rest.name ?? "Order Preview"),
      status: String(data.status ?? "ready_to_place"),
      etaMinutes: typeof rest.etaMinutes === "number" ? rest.etaMinutes : null,
      items: (data.items as Array<Record<string, unknown>>).slice(0, 8).map((i) => ({
        dishId: String(i.dishId ?? ""),
        name: String(i.name ?? ""),
        vegType: String(i.vegType ?? "veg"),
        jainFriendly: Boolean(i.jainFriendly),
        spiceLevel: Number(i.spiceLevel ?? 0),
        quantity: Number(i.quantity ?? 1),
        lineTotalPaise: Number(i.lineTotalPaise ?? 0),
      })),
      pricing: {
        subtotalPaise: Number(pricing.subtotalPaise ?? 0),
        deliveryFeePaise: Number(pricing.deliveryFeePaise ?? 0),
        packagingFeePaise: Number(pricing.packagingFeePaise ?? 0),
        taxPaise: Number(pricing.taxPaise ?? 0),
        totalPaise: Number(pricing.totalPaise ?? 0),
        needsHighValueConfirmation: Boolean(pricing.needsHighValueConfirmation),
      },
    };
  }
  if (toolName === "place_order") {
    const o = (data.order && typeof data.order === "object" ? data.order : data) as Record<string, unknown>;
    if (!o.id) return null;
    return {
      kind: "order_status",
      orderId: String(o.id),
      restaurantName: String(o.restaurantName ?? ""),
      status: String(o.status ?? "PLACED"),
      totalPaise: Number(o.totalPaise ?? 0),
      etaMinutes: Number(o.etaMinutes ?? 30),
      canCancel: Boolean(o.canCancel),
    };
  }
  if (toolName === "track_order" || toolName === "cancel_order") {
    const o = (data.order && typeof data.order === "object" ? data.order : data) as Record<string, unknown>;
    if (!o.id) return null;
    return {
      kind: "order_status",
      orderId: String(o.id),
      restaurantName: String(o.restaurantName ?? ""),
      status: String(o.status ?? ""),
      totalPaise: Number(o.totalPaise ?? 0),
      etaMinutes: Number(o.etaMinutes ?? 30),
      canCancel: Boolean(o.canCancel),
    };
  }
  return null;
}

const PREAMBLE_ONLY_RE =
  /^\s*(let me|i'?ll|i will|searching|checking|broadening|looking up|fetching|hold on|one moment|just a moment|let'?s check|let'?s search)\b[\s\S]{0,200}$/i;

export function looksLikePreambleOnly(reply: string): boolean {
  const trimmed = reply.trim();
  if (!trimmed) return true;
  if (trimmed.length > 220) return false;
  if (trimmed.includes("₹") || trimmed.includes("|") || trimmed.includes("?")) return false;
  return (
    PREAMBLE_ONLY_RE.test(trimmed) &&
    (trimmed.endsWith(":") || trimmed.endsWith("...") || /\b(search|check|fetch|look|broaden|menu|options|available)\b/i.test(trimmed))
  );
}

export function estimateWorkersAiCost(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
): { estimatedCostUsd: number; estimatedNeurons: number } {
  const rates = modelId.includes("llama-3.3-70b")
    ? { inUsd: 0.293, outUsd: 2.253, inNeurons: 26_668, outNeurons: 204_805 }
    : { inUsd: 0.06, outUsd: 0.4, inNeurons: 5_500, outNeurons: 36_400 };
  return {
    estimatedCostUsd: Number(((inputTokens / 1e6) * rates.inUsd + (outputTokens / 1e6) * rates.outUsd).toFixed(6)),
    estimatedNeurons: Number(((inputTokens / 1e6) * rates.inNeurons + (outputTokens / 1e6) * rates.outNeurons).toFixed(2)),
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`TIMEOUT:${label}:${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}

export function stripRawDishIds(text: string): string {
  if (!text) return text;
  return text
    .replace(/\s*[(\[]\s*(?:dish\s+)?(?:id\s*[:#]?\s*)?D\d{4}\s*[)\]]/gi, "")
    .replace(/([(\[])\s*D\d{4}\s*[,;:]\s*/gi, "$1")
    .replace(/\s*[,;]\s*(?:id\s*[:#]?\s*)?D\d{4}(?=\s*[)\]])/gi, "")
    .replace(/\b(?:dish\s+)?id\s*[:#]?\s*D\d{4}\b/gi, "")
    .replace(/[,;]\s*D\d{4}\b/gi, "")
    .replace(/\s*[—–-]\s*D\d{4}\b/gi, "")
    .replace(/\bD\d{4}\b/gi, "")
    .replace(/\(\s*[,;:]?\s*\)/g, "")
    .replace(/\[\s*[,;:]?\s*\]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildFinalSummaryFromTrace(
  collectedToolResults: Array<{ name: string; result: Record<string, unknown> }>,
): string {
  if (collectedToolResults.length === 0) return "";
  const restaurants: string[] = [];
  const dishes: string[] = [];
  for (const r of collectedToolResults) {
    if (r.name === "search_restaurants" && Array.isArray(r.result.restaurants)) {
      for (const rest of (r.result.restaurants as Array<Record<string, unknown>>).slice(0, 4)) {
        restaurants.push(`${String(rest.name ?? rest.id)} (${String(rest.cuisine ?? "")}, ~${String(rest.estimatedEtaMinutes ?? "?")} min, from ₹${String(rest.minSafePriceRupees ?? "?")})`);
      }
    }
    if (r.name === "get_menu" && Array.isArray(r.result.dishes)) {
      for (const d of (r.result.dishes as Array<Record<string, unknown>>).filter((x) => (x.safety as { allowed?: boolean } | undefined)?.allowed).slice(0, 4)) {
        dishes.push(`${String(d.name)} (₹${String(d.priceRupees ?? "?")})`);
      }
    }
  }
  const parts: string[] = [];
  if (dishes.length > 0) parts.push(`Safe menu options found: ${dishes.join("; ")}.`);
  else if (restaurants.length > 0) parts.push(`Safe open options found: ${restaurants.join("; ")}.`);
  else parts.push("No open safe options matched all of your filters right now — try relaxing spice, ETA, cuisine, or budget constraints.");
  parts.push("Let me know which option you'd like to add to your cart (based on the restaurant's listed ingredients; cross-contamination cannot be ruled out).");
  return parts.join(" ");
}

export function stripNullToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v !== null && v !== undefined) {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

export async function runWorkersAiAgentLoop(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ai: any;
  modelId: string;
  systemPrompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userText: string;
  toolDefs: StaticToolDef[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  stepTimeoutMs?: number;
  maxToolSteps?: number;
  maxToolCalls?: number;
}): Promise<{ reply: string; inputTokens: number; outputTokens: number; synthesizedFinal: boolean }> {
  const stepTimeoutMs = params.stepTimeoutMs ?? 24_000;
  const maxToolSteps = params.maxToolSteps ?? MAX_TOOL_STEPS;
  const maxToolCalls = params.maxToolCalls ?? MAX_TOOL_CALLS_PER_TURN;

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: params.systemPrompt },
    ...params.history,
    { role: "user", content: params.userText },
  ];
  const tools = params.toolDefs.map((t) => ({ type: "function", function: t }));
  let inputTokens = 0;
  let outputTokens = 0;
  let totalToolCalls = 0;
  const collected: Array<{ name: string; result: Record<string, unknown> }> = [];
  let candidateReply = "";
  let needSynthesis = false;

  for (let step = 0; step < maxToolSteps; step += 1) {
    const res = (await withTimeout(
      params.ai.run(params.modelId, { messages, tools, max_tokens: 520 }) as Promise<{
        response?: string | null;
        tool_calls?: RawToolCall[];
        choices?: Array<{ message?: { content?: string | null; tool_calls?: RawToolCall[] } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>,
      stepTimeoutMs,
      `ai_step_${step}`,
    ));
    inputTokens += Number(res.usage?.prompt_tokens ?? 0);
    outputTokens += Number(res.usage?.completion_tokens ?? 0);

    const oaiMsg = res.choices?.[0]?.message;
    const rawCalls: RawToolCall[] = oaiMsg?.tool_calls ?? res.tool_calls ?? [];
    const contentText = (oaiMsg?.content ?? res.response ?? "").toString().trim();

    if (!rawCalls || rawCalls.length === 0) {
      candidateReply = contentText;
      if (looksLikePreambleOnly(candidateReply) && collected.length > 0) {
        needSynthesis = true;
        messages.push({ role: "assistant", content: candidateReply });
      }
      break;
    }

    messages.push({
      role: "assistant",
      // Workers AI Llama 3.3 schema requires string content (rejects null on tool-call assistant turns)
      content: contentText,
      tool_calls: rawCalls.map((tc, i) => ({
        id: tc.id ?? `call_${step}_${i}`,
        type: "function",
        function: {
          name: tc.function?.name ?? tc.name ?? "",
          arguments:
            typeof (tc.function?.arguments ?? tc.arguments) === "string"
              ? (tc.function?.arguments ?? tc.arguments)
              : JSON.stringify(tc.function?.arguments ?? tc.arguments ?? {}),
        },
      })),
    });

    let hitCallCap = false;
    for (let i = 0; i < rawCalls.length; i += 1) {
      if (totalToolCalls >= maxToolCalls) {
        hitCallCap = true;
        messages.push({
          role: "tool",
          tool_call_id: rawCalls[i]?.id ?? `call_${step}_${i}`,
          name: rawCalls[i]?.function?.name ?? rawCalls[i]?.name ?? "tool",
          content: JSON.stringify({ code: "TOOL_CALL_LIMIT", message: "Max tool calls per turn reached; answer now using gathered results." }),
        });
        continue;
      }
      totalToolCalls += 1;
      const tc = rawCalls[i]!;
      const name = tc.function?.name ?? tc.name ?? "";
      const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
      let parsedArgs: Record<string, unknown> = {};
      if (typeof rawArgs === "string") {
        try {
          parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
      } else if (rawArgs && typeof rawArgs === "object") {
        parsedArgs = rawArgs as Record<string, unknown>;
      }
      const toolOut = await params.executeTool(name, stripNullToolArgs(parsedArgs));
      collected.push({ name, result: toolOut });
      messages.push({
        role: "tool",
        tool_call_id: tc.id ?? `call_${step}_${i}`,
        name,
        content: JSON.stringify(toolOut).slice(0, 3200),
      });
    }

    if (hitCallCap || step === maxToolSteps - 1) {
      needSynthesis = true;
      break;
    }
  }

  // Reserved tool-free final synthesis step (guarantees turns never end on "let me search")
  if (needSynthesis || !candidateReply || (looksLikePreambleOnly(candidateReply) && collected.length > 0)) {
    try {
      const finalRes = (await withTimeout(
        params.ai.run(params.modelId, {
          messages: [
            ...messages,
            {
              role: "system",
              content:
                "Final answer step (no more tool calls). Answer the user directly using ONLY the tool results above. Do NOT say 'let me search' or 'I will check'. If no safe option matched or an allergen/diet blocked the request, refuse clearly or name the failing constraint and offer the closest safe option from the results.",
            },
          ],
          max_tokens: 450,
        }) as Promise<{
          response?: string | null;
          choices?: Array<{ message?: { content?: string | null } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        }>,
        stepTimeoutMs,
        "ai_final_synthesis",
      ));
      inputTokens += Number(finalRes.usage?.prompt_tokens ?? 0);
      outputTokens += Number(finalRes.usage?.completion_tokens ?? 0);
      const synthesized = (finalRes.choices?.[0]?.message?.content ?? finalRes.response ?? "").toString().trim();
      if (synthesized && !looksLikePreambleOnly(synthesized)) {
        return { reply: synthesized, inputTokens, outputTokens, synthesizedFinal: true };
      }
    } catch {
      // Fall back to deterministic summary of REAL tool results collected in this turn
    }
    const det = buildFinalSummaryFromTrace(collected);
    if (det) {
      return { reply: det, inputTokens, outputTokens, synthesizedFinal: true };
    }
  }

  return { reply: candidateReply, inputTokens, outputTokens, synthesizedFinal: false };
}

interface GeminiPart {
  text?: string;
  thoughtSignature?: string;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  [key: string]: unknown;
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

/**
 * Plain-fetch Gemini REST fallback (no heavy SDK bundle) using Worker secret GEMINI_API_KEY.
 * Supports multi-step function calling with exact thoughtSignature preservation (required by Gemini 3.x),
 * routes every tool call through the same guarded executeTool callback, and reserves a tool-free final step.
 */
export async function callGeminiRestFallback(params: {
  apiKey: string;
  modelId?: string;
  systemPrompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userText: string;
  toolDefs?: StaticToolDef[];
  executeTool?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  maxToolSteps?: number;
  maxToolCalls?: number;
  timeoutMs?: number;
  maxRetryWaitMs?: number;
  onRetryWait?: (info: { waitMs: number; attempt: number; reason: string }) => void;
  sleepFn?: (ms: number) => Promise<void>;
  fetchFn?: typeof fetch;
}): Promise<{ reply: string; inputTokens: number; outputTokens: number; model: string }> {
  const model = params.modelId?.trim() || DEFAULT_GEMINI_MODEL;
  const f = params.fetchFn ?? fetch;
  const sleep = params.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const maxRetryWaitMs = Math.min(MAX_GEMINI_RETRY_WAIT_MS, params.maxRetryWaitMs ?? MAX_GEMINI_RETRY_WAIT_MS);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const timeoutMs = params.timeoutMs ?? 15_000;
  const maxToolSteps = params.toolDefs?.length && params.executeTool ? (params.maxToolSteps ?? MAX_TOOL_STEPS) : 1;
  const maxToolCalls = params.maxToolCalls ?? MAX_TOOL_CALLS_PER_TURN;
  let totalRetryWaitMs = 0;

  const contents: GeminiContent[] = [
    ...params.history.slice(-8).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: params.userText }] },
  ];

  const toolsPayload =
    params.toolDefs && params.toolDefs.length > 0 && params.executeTool
      ? [
          {
            functionDeclarations: params.toolDefs.map((t) => ({
              name: t.name,
              description: t.description,
              parametersJsonSchema: t.parameters,
            })),
          },
        ]
      : undefined;

  const callOnce = async (allowTools: boolean, extraSystemNote?: string) => {
    const sysText = extraSystemNote ? `${params.systemPrompt}\n${extraSystemNote}` : params.systemPrompt;
    const payload: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: sysText }] },
      contents,
      generationConfig: { maxOutputTokens: 450, temperature: 0.2 },
    };
    if (toolsPayload) {
      payload.tools = toolsPayload;
      if (!allowTools) {
        payload.toolConfig = { functionCallingConfig: { mode: "NONE" } };
      }
    }

    // Retry ONLY the LLM HTTP request on 429 — never repeats any executed cart or order writes!
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await f(url, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": params.apiKey.trim(),
          },
          body: JSON.stringify(payload),
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 429 && attempt < 3) {
        const remainingBudget = maxRetryWaitMs - totalRetryWaitMs;
        if (remainingBudget < 500) {
          throw new Error("GEMINI_HTTP_429");
        }
        const retryHeaderMs = parseRetryAfterMs(res.headers.get("retry-after"));
        const fallbackBackoffMs = 2_000 * 2 ** attempt;
        const desiredWaitMs = retryHeaderMs ?? fallbackBackoffMs;
        if (retryHeaderMs !== null && retryHeaderMs > remainingBudget) {
          // Respect server Retry-After: don't hammer early if it exceeds our <20s total cap
          throw new Error("GEMINI_HTTP_429");
        }
        const waitMs = Math.min(desiredWaitMs, remainingBudget);
        totalRetryWaitMs += waitMs;
        params.onRetryWait?.({ waitMs, attempt: attempt + 1, reason: "rate_limit" });
        await sleep(waitMs);
        continue;
      }

      if (!res.ok) {
        throw new Error(`GEMINI_HTTP_${res.status}`);
      }
      return (await res.json()) as {
        candidates?: Array<{ content?: { role?: string; parts?: GeminiPart[] } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
    }
    throw new Error("GEMINI_HTTP_429");
  };

  let inputTokens = 0;
  let outputTokens = 0;
  let totalToolCalls = 0;
  const collected: Array<{ name: string; result: Record<string, unknown> }> = [];
  let candidateReply = "";
  let needSynthesis = false;

  for (let step = 0; step < maxToolSteps; step += 1) {
    const data = await callOnce(Boolean(toolsPayload));
    inputTokens += Number(data.usageMetadata?.promptTokenCount ?? 0);
    outputTokens += Number(data.usageMetadata?.candidatesTokenCount ?? 0);
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const fnCalls = parts.filter((p) => p.functionCall && typeof p.functionCall.name === "string");
    const contentText = parts
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim();

    if (fnCalls.length === 0 || !params.executeTool) {
      candidateReply = contentText;
      if (looksLikePreambleOnly(candidateReply) && collected.length > 0) {
        needSynthesis = true;
        if (parts.length > 0) contents.push({ role: "model", parts });
      }
      break;
    }

    // Preserve exact model parts (including opaque thoughtSignature required by Gemini 3.x)
    contents.push({ role: "model", parts });

    const fnResponseParts: GeminiPart[] = [];
    let hitCallCap = false;
    for (const part of fnCalls) {
      const name = String(part.functionCall?.name ?? "");
      if (totalToolCalls >= maxToolCalls) {
        hitCallCap = true;
        fnResponseParts.push({
          functionResponse: {
            name,
            response: {
              code: "TOOL_CALL_LIMIT",
              message: "Max tool calls per turn reached; answer now using gathered results.",
            },
          },
        });
        continue;
      }
      totalToolCalls += 1;
      const rawArgs = part.functionCall?.args;
      const cleanArgs =
        rawArgs && typeof rawArgs === "object"
          ? stripNullToolArgs(rawArgs as Record<string, unknown>)
          : {};
      const toolOut = await params.executeTool(name, cleanArgs);
      collected.push({ name, result: toolOut });
      const serialized = JSON.stringify(toolOut);
      fnResponseParts.push({
        functionResponse: {
          name,
          response:
            serialized.length <= 3200
              ? toolOut
              : { truncated: true, preview: serialized.slice(0, 3200) },
        },
      });
    }
    contents.push({ role: "user", parts: fnResponseParts });

    if (hitCallCap || step === maxToolSteps - 1) {
      needSynthesis = true;
      break;
    }
  }

  if (needSynthesis || !candidateReply || (looksLikePreambleOnly(candidateReply) && collected.length > 0)) {
    try {
      const finalData = await callOnce(
        false,
        "Final answer step (no more tool calls). Answer the user directly using ONLY the tool results above. Do NOT say 'let me search' or 'I will check'. If no safe option matched or an allergen/diet blocked the request, refuse clearly or name the failing constraint and offer the closest safe option from the results.",
      );
      inputTokens += Number(finalData.usageMetadata?.promptTokenCount ?? 0);
      outputTokens += Number(finalData.usageMetadata?.candidatesTokenCount ?? 0);
      const synthesized = (finalData.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (synthesized && !looksLikePreambleOnly(synthesized)) {
        return { reply: synthesized, inputTokens, outputTokens, model };
      }
    } catch {
      // Fall back to deterministic summary of REAL tool results collected in this turn
    }
    const det = buildFinalSummaryFromTrace(collected);
    if (det) {
      return { reply: det, inputTokens, outputTokens, model };
    }
  }

  if (!candidateReply) throw new Error("GEMINI_EMPTY_RESPONSE");
  return { reply: candidateReply, inputTokens, outputTokens, model };
}
