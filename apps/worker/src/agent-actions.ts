export type McpCallFn = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ ok: boolean; data: Record<string, unknown> }>;

const SWAP_LESS_SPICY_RE =
  /\b(swap|replace|switch|change)\b.{0,50}\b(less\s+spicy|milder|mild|not\s+as\s+spicy|kam\s+teekha|kam\s+tikha|lower\s+spice)\b/i;

export function parseSwapLessSpicyRequest(text: string): { isSwap: boolean; targetHint: string | null } {
  if (!SWAP_LESS_SPICY_RE.test(text)) return { isSwap: false, targetHint: null };
  const m = /\b(?:swap|replace|switch|change)\s+(?:the\s+)?([a-z][a-z\s]{1,25}?)\s+(?:for|with|to)\b/i.exec(text);
  const raw = m?.[1]?.trim().toLowerCase() ?? "";
  const hint = raw && !["it", "this", "that", "item", "dish", "one", "cart"].includes(raw) ? raw : null;
  return { isSwap: true, targetHint: hint };
}

function formatPaiseShort(paise: number): string {
  const rs = paise / 100;
  return Number.isInteger(rs) ? `₹${rs}` : `₹${rs.toFixed(2)}`;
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
