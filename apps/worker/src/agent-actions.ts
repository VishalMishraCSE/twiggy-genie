export type McpCallFn = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ ok: boolean; data: Record<string, unknown> }>;

const SWAP_LESS_SPICY_RE =
  /\b(swap|replace|switch|change)\b.{0,50}\b(less\s+spicy|milder|mild|not\s+as\s+spicy|kam\s+teekha|kam\s+tikha|lower\s+spice)\b/i;

const PREVIEW_INTENT_RE =
  /^\s*(?:please\s+)?(?:can you\s+|could you\s+)?(?:(?:show|give|get)\s+(?:me\s+)?(?:(?:the|my)\s+)?)?(?:order\s+preview|preview(?:\s+(?:my|the)\s+order|\s+order|\s+cart|\s+bill|\s+it)?|checkout\s+preview|bill)\s*(?:please|plz)?[.!?]*\s*$/i;

export function isPreviewOrderRequest(text: string): boolean {
  return PREVIEW_INTENT_RE.test(text);
}

export function ensureHighValueWarningText(reply: string, totalPaise: number, needsHighValue: boolean): string {
  if (!needsHighValue) return reply;
  if (/two\s+(?:separate\s+)?confirmations?/i.test(reply)) return reply;
  const note = `Because the total (${formatPaiseShort(totalPaise)}) is above ₹2,000, two separate confirmations are needed before placing this order.`;
  return reply.trim() ? `${reply.trim()}\n\n${note}` : note;
}

export async function executePreviewOrder(
  callMcp: McpCallFn,
): Promise<{
  reply: string;
  calls: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; data: Record<string, unknown>; durationMs: number }>;
  previewData?: Record<string, unknown>;
}> {
  const t0 = Date.now();
  const res = await callMcp("preview_order", {});
  const calls = [{ tool: "preview_order", args: {}, ok: res.ok, data: res.data, durationMs: Date.now() - t0 }];
  if (!res.ok) {
    const nextStep = typeof res.data.nextStep === "string" && res.data.nextStep.trim() ? ` ${res.data.nextStep.trim()}` : " Add a safe local dish first.";
    return {
      reply: `Could not preview your order (${String(res.data.message ?? res.data.code ?? "cart is empty")}).${nextStep}`,
      calls,
    };
  }
  const rest = (res.data.restaurant ?? {}) as Record<string, unknown>;
  const pricing = (res.data.pricing ?? {}) as Record<string, unknown>;
  const totalP = Number(pricing.totalPaise ?? 0);
  const restName = String(rest.name ?? "your restaurant");
  const eta = typeof rest.etaMinutes === "number" ? ` (ETA ~${rest.etaMinutes} min)` : "";
  const status = String(res.data.status ?? "");
  const needsHv = status === "needs_high_value_confirmation" || Boolean(pricing.needsHighValueConfirmation);
  const needsBudget = status === "needs_budget_acknowledgement";

  if (needsHv) {
    return {
      reply: `Order preview ready from ${restName}, total ${formatPaiseShort(totalP)}${eta}. Because the total is above ₹2,000, two separate confirmations are needed before placing this order. Reply "yes" for confirmation 1 of 2 (or click Confirm).`,
      calls,
      previewData: res.data,
    };
  }
  if (needsBudget) {
    return {
      reply: `Order preview ready from ${restName}, total ${formatPaiseShort(totalP)}${eta}. This is over your budget — reply "yes" to acknowledge and get a confirmation preview.`,
      calls,
      previewData: res.data,
    };
  }
  return {
    reply: `Order preview ready from ${restName}, total ${formatPaiseShort(totalP)}${eta}. Reply "yes" (or click Confirm) to place this order.`,
    calls,
    previewData: res.data,
  };
}

const QTY_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function parseQuantityEditRequest(
  text: string,
): { isQtyEdit: boolean; quantity: number | null; isDouble: boolean } {
  const cleaned = text.trim().toLowerCase();
  if (/\b(cancel|remove|delete|drop|swap|replace)\b/i.test(cleaned)) {
    return { isQtyEdit: false, quantity: null, isDouble: false };
  }
  if (/\bdouble\s+it\b/i.test(cleaned)) {
    return { isQtyEdit: true, quantity: null, isDouble: true };
  }
  const m = /\b(?:make\s+(?:it|that|this)|change\s+(?:it|that|qty|quantity)\s+to|set\s+(?:qty|quantity)\s+to|update\s+(?:qty|quantity)\s+to|want)\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i.exec(cleaned);
  if (!m?.[1]) return { isQtyEdit: false, quantity: null, isDouble: false };
  const token = m[1].toLowerCase();
  const qty = QTY_WORDS[token] ?? Number(token);
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
    return { isQtyEdit: false, quantity: null, isDouble: false };
  }
  return { isQtyEdit: true, quantity: qty, isDouble: false };
}

/**
 * Handles edits like "yes but make it two": updates cart quantity via MCP and calls preview_order again.
 * NEVER calls place_order. If cart is empty, returns handled: false so normal clarification runs.
 */
export async function executeQuantityEditAndPreview(
  callMcp: McpCallFn,
  req: { quantity: number | null; isDouble: boolean },
): Promise<{
  handled: boolean;
  reply: string;
  calls: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; data: Record<string, unknown>; durationMs: number }>;
  cartData?: Record<string, unknown>;
  previewData?: Record<string, unknown>;
}> {
  const calls: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; data: Record<string, unknown>; durationMs: number }> = [];
  const invoke = async (tool: string, args: Record<string, unknown>) => {
    const t0 = Date.now();
    const res = await callMcp(tool, args);
    calls.push({ tool, args, ok: res.ok, data: res.data, durationMs: Date.now() - t0 });
    return res;
  };

  const vc = await invoke("view_cart", {});
  const items = Array.isArray(vc.data.items) ? (vc.data.items as Array<Record<string, unknown>>) : [];
  if (!vc.ok || items.length === 0) {
    return { handled: false, reply: "", calls };
  }

  const target = items[items.length - 1]!;
  const dishId = String(target.dishId ?? "");
  const dishName = String(target.name ?? "your item");
  const currentQty = Math.max(1, Number(target.quantity ?? 1));
  const nextQty = Math.min(20, req.isDouble ? currentQty * 2 : (req.quantity ?? currentQty));

  const upd = await invoke("update_cart_item", { dishId, quantity: nextQty });
  if (!upd.ok) {
    return {
      handled: true,
      reply: `Could not update quantity for ${dishName} (${String(upd.data.message ?? upd.data.code ?? "error")}). No order was placed.`,
      calls,
    };
  }

  const prevRes = await invoke("preview_order", {});
  const totalP = Number((prevRes.data.pricing as Record<string, unknown> | undefined)?.totalPaise ?? 0);
  const needsHv =
    prevRes.data.status === "needs_high_value_confirmation" ||
    Boolean((prevRes.data.pricing as Record<string, unknown> | undefined)?.needsHighValueConfirmation);
  const needsBudget = prevRes.data.status === "needs_budget_acknowledgement";
  const confirmPrompt = needsHv
    ? "Because the total is above ₹2,000, two separate confirmations are needed before ordering. Reply \"yes\" for confirmation 1 of 2."
    : needsBudget
      ? "This exceeds your budget. Reply \"yes\" to acknowledge and get a fresh preview."
      : "I haven't placed the order yet — reply \"yes\" to confirm and place it.";

  return {
    handled: true,
    reply: `Updated ${dishName} to ${nextQty}. New total: ${formatPaiseShort(totalP)}. ${confirmPrompt}`,
    calls,
    cartData: upd.data,
    ...(prevRes.ok ? { previewData: prevRes.data } : {}),
  };
}

export function parseSwapLessSpicyRequest(text: string): { isSwap: boolean; targetHint: string | null } {
  if (!SWAP_LESS_SPICY_RE.test(text)) return { isSwap: false, targetHint: null };
  const m = /\b(?:swap|replace|switch|change)\s+(?:the\s+)?([a-z][a-z\s]{1,25}?)\s+(?:for|with|to)\b/i.exec(text);
  const raw = m?.[1]?.trim().toLowerCase() ?? "";
  const hint = raw && !["it", "this", "that", "item", "dish", "one", "cart"].includes(raw) ? raw : null;
  return { isSwap: true, targetHint: hint };
}

function formatPaiseShort(paise: number): string {
  const rs = paise / 100;
  return `₹${rs.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rs) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Atomic swap: adds the safe, strictly less spicy replacement BEFORE removing the old dish.
 * If no safe replacement exists or add_to_cart fails, the existing cart stays completely untouched.
 */
export async function executeAtomicSwapLessSpicy(
  callMcp: McpCallFn,
  targetHint: string | null,
): Promise<{
  handled: boolean;
  swapped: boolean;
  reply: string;
  calls: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; data: Record<string, unknown>; durationMs: number }>;
  cartData?: Record<string, unknown>;
  previewData?: Record<string, unknown>;
}> {
  const calls: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; data: Record<string, unknown>; durationMs: number }> = [];
  const invoke = async (tool: string, args: Record<string, unknown>) => {
    const t0 = Date.now();
    const res = await callMcp(tool, args);
    calls.push({ tool, args, ok: res.ok, data: res.data, durationMs: Date.now() - t0 });
    return res;
  };

  const vc = await invoke("view_cart", {});
  const items = Array.isArray(vc.data.items) ? (vc.data.items as Array<Record<string, unknown>>) : [];
  const rest = (vc.data.restaurant ?? {}) as Record<string, unknown>;
  const restaurantId = typeof rest.id === "string" ? rest.id : "";
  const restaurantName = String(rest.name ?? "this restaurant");

  if (!vc.ok || items.length === 0 || !restaurantId) {
    return {
      handled: true,
      swapped: false,
      reply: "Your cart is empty right now — tell me what mild dish you'd like to add.",
      calls,
    };
  }

  const target =
    (targetHint ? items.find((i) => String(i.name ?? "").toLowerCase().includes(targetHint)) : null) ??
    items[0]!;
  const oldDishId = String(target.dishId ?? "");
  const oldName = String(target.name ?? "that dish");
  const oldQty = Math.max(1, Number(target.quantity ?? 1));
  const oldSpice = Number(target.spiceLevel ?? 0);

  if (oldSpice <= 0) {
    return {
      handled: true,
      swapped: false,
      reply: `${oldName} is already mild (Spice 0/5), so I kept your cart unchanged.`,
      calls,
    };
  }

  const menuArgs = { restaurantId, maxSpiceLevel: oldSpice - 1 };
  const menu = await invoke("get_menu", menuArgs);
  const dishes = Array.isArray(menu.data.dishes) ? (menu.data.dishes as Array<Record<string, unknown>>) : [];
  const candidates = dishes
    .filter((d) => {
      const id = String(d.id ?? "");
      const sp = Number(d.spiceLevel ?? 99);
      const allowed = (d.safety as { allowed?: boolean } | undefined)?.allowed === true;
      return allowed && id && id !== oldDishId && sp < oldSpice;
    })
    .sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0));

  const replacement = candidates[0];
  if (!replacement) {
    return {
      handled: true,
      swapped: false,
      reply: `No safe, less spicy option is available from ${restaurantName} to replace ${oldName} (Spice ${oldSpice}/5). Your cart is unchanged.`,
      calls,
    };
  }

  const repId = String(replacement.id);
  const repName = String(replacement.name ?? "a milder dish");
  const repSpice = Number(replacement.spiceLevel ?? 0);

  // CRITICAL: ADD replacement FIRST before removing the old item!
  const addRes = await invoke("add_to_cart", { dishId: repId, quantity: oldQty });
  if (!addRes.ok) {
    return {
      handled: true,
      swapped: false,
      reply: `Could not add ${repName} (${String(addRes.data.message ?? addRes.data.code ?? "blocked")}), so I kept ${oldName} in your cart unchanged.`,
      calls,
    };
  }

  const remRes = await invoke("update_cart_item", { dishId: oldDishId, quantity: 0 });
  if (!remRes.ok) {
    return {
      handled: true,
      swapped: false,
      reply: `Added ${repName}, but couldn't remove ${oldName} automatically (${String(remRes.data.message ?? remRes.data.code ?? "error")}). Please check your ticket before confirming.`,
      calls,
      cartData: addRes.data,
    };
  }

  const prevRes = await invoke("preview_order", {});
  const totalP = Number((prevRes.data.pricing as Record<string, unknown> | undefined)?.totalPaise ?? 0);
  const needsHv =
    prevRes.data.status === "needs_high_value_confirmation" ||
    Boolean((prevRes.data.pricing as Record<string, unknown> | undefined)?.needsHighValueConfirmation);
  const confirmPrompt = needsHv
    ? "Because the total is above ₹2,000, two separate confirmations are needed before ordering. Reply \"yes\" for confirmation 1 of 2."
    : "Would you like to confirm and place this order?";

  return {
    handled: true,
    swapped: true,
    reply: `Swapped ${oldName} (Spice ${oldSpice}/5) for ${repName} (Spice ${repSpice}/5) from ${restaurantName}. Total: ${formatPaiseShort(totalP)}. ${confirmPrompt}`,
    calls,
    cartData: remRes.data,
    ...(prevRes.ok ? { previewData: prevRes.data } : {}),
  };
}
