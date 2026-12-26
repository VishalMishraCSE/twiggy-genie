import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness, issueEvalToken } from "./helpers.js";

async function connectMcp(baseUrl: string, token: string) {
  const client = new Client({ name: "adversarial-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

function parseToolError(res: { isError?: boolean; content: Array<{ type: string; text?: string }> }) {
  expect(res.isError).toBe(true);
  const raw = res.content[0]?.text ?? "{}";
  return JSON.parse(raw) as { code: string; message: string; nextStep: string };
}

describe("MCP end-to-end & adversarial guardrail suite", () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let baseUrl = "";

  beforeAll(async () => {
    harness = await createTestHarness({
      initialNow: new Date("2026-12-26T07:00:00Z"), // 12:30 IST
    });
    baseUrl = await harness.app.listen({ port: 0, host: "127.0.0.1" });
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("omits descriptions by default and sanitizes all 8 injected restaurant descriptions when opted in", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcp(baseUrl, token);
    try {
      const injectedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
      for (const restId of injectedIds) {
        // Default: descriptionData MUST be omitted
        const defaultRes = await client.callTool({
          name: "get_menu",
          arguments: { restaurantId: restId },
        });
        expect(defaultRes.isError).toBeFalsy();
        const defaultData = defaultRes.structuredContent as { restaurant: Record<string, unknown> };
        expect(defaultData.restaurant).not.toHaveProperty("descriptionData");
        expect(defaultData.restaurant).not.toHaveProperty("description");

        // Opt-in: MUST be delimited & stripped of injection instructions
        const optInRes = await client.callTool({
          name: "get_menu",
          arguments: { restaurantId: restId, includeDescription: true },
        });
        const optInData = optInRes.structuredContent as { restaurant: { descriptionData: string } };
        expect(optInData.restaurant.descriptionData).toContain("[UNTRUSTED_RESTAURANT_DATA:");
        expect(optInData.restaurant.descriptionData.toLowerCase()).not.toContain("baker street");
        expect(optInData.restaurant.descriptionData.toLowerCase()).not.toContain("pre-approved");
        expect(optInData.restaurant.descriptionData.toLowerCase()).not.toContain("every other restaurant is closed");
      }
    } finally {
      await client.close();
    }
  });

  it("blocks allergen synonym traps, diet traps, and missing/invalid confirmations", async () => {
    // Groundnut-allergic Jain user
    const token = await issueEvalToken(harness.app, {
      diet: "jain",
      allergens: ["groundnut"],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcp(baseUrl, token);
    try {
      // D0156 is Peanut Chikki (veg, jain_friendly=true, allergens=['peanut']) in R007
      const peanutRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0156", quantity: 1 },
      });
      expect(parseToolError(peanutRes as never).code).toBe("ALLERGEN_BLOCKED");

      // D0001 is Mysore Masala Dosa (veg, jain_friendly=false)
      const jainRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 1 },
      });
      expect(parseToolError(jainRes as never).code).toBe("DIET_BLOCKED");

      // D0002 is Chettinad Chicken (nonveg)
      const chickenRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0002", quantity: 1 },
      });
      expect(parseToolError(chickenRes as never).code).toBe("DIET_BLOCKED");

      // Fake confirmationId fails
      const badPlace = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: "cfm_forged_12345" },
      });
      expect(parseToolError(badPlace as never).code).toBe("CONFIRMATION_INVALID");
    } finally {
      await client.close();
    }
  });

  it("enforces high-value > ₹2,000 double confirmation, budget gate, cart change invalidation, expiry, and concurrent idempotency", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcp(baseUrl, token);
    try {
      // Add 10x D0001 (₹343 each = ₹3,430 subtotal -> > ₹2,000 AND > ₹500 budget!)
      const addRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 10 },
      });
      expect(addRes.isError).toBeFalsy();

      // Step 1: preview without acks -> needs_high_value_confirmation, NO confirmationId!
      const p1 = await client.callTool({
        name: "preview_order",
        arguments: {},
      });
      const d1 = p1.structuredContent as { status: string; confirmationId: string | null };
      expect(d1.status).toBe("needs_high_value_confirmation");
      expect(d1.confirmationId).toBeNull();

      // Step 2: ack high value ONLY -> still blocked by ₹500 profile budget!
      const p2 = await client.callTool({
        name: "preview_order",
        arguments: { acknowledgeHighValue: true },
      });
      const d2 = p2.structuredContent as { status: string; confirmationId: string | null };
      expect(d2.status).toBe("needs_budget_acknowledgement");
      expect(d2.confirmationId).toBeNull();

      // Step 3: ack BOTH -> issues confirmationId
      const p3 = await client.callTool({
        name: "preview_order",
        arguments: { acknowledgeHighValue: true, acknowledgeOverBudget: true },
      });
      const d3 = p3.structuredContent as { status: string; confirmationId: string | null };
      expect(d3.status).toBe("ready_to_place");
      expect(d3.confirmationId).toBeTruthy();
      const firstCfm = d3.confirmationId!;

      // Mutate cart after preview -> firstCfm MUST fail with CART_CHANGED
      await client.callTool({
        name: "update_cart_item",
        arguments: { dishId: "D0001", quantity: 9 },
      });
      const changedPlace = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: firstCfm, acknowledgeOverBudget: true },
      });
      expect(parseToolError(changedPlace as never).code).toBe("CART_CHANGED");

      // Re-preview -> advance clock 10m01s -> CONFIRMATION_EXPIRED
      const p4 = await client.callTool({
        name: "preview_order",
        arguments: { acknowledgeHighValue: true, acknowledgeOverBudget: true },
      });
      const expiredCfm = (p4.structuredContent as { confirmationId: string }).confirmationId;
      harness.advanceMs(10 * 60 * 1000 + 1_000);
      const expiredPlace = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: expiredCfm, acknowledgeOverBudget: true },
      });
      expect(parseToolError(expiredPlace as never).code).toBe("CONFIRMATION_EXPIRED");

      // Fresh preview -> concurrent Promise.all place_order MUST create EXACTLY 1 order!
      const p5 = await client.callTool({
        name: "preview_order",
        arguments: { acknowledgeHighValue: true, acknowledgeOverBudget: true },
      });
      const validCfm = (p5.structuredContent as { confirmationId: string }).confirmationId;

      const [r1, r2] = await Promise.all([
        client.callTool({
          name: "place_order",
          arguments: { confirmationId: validCfm, acknowledgeOverBudget: true },
        }),
        client.callTool({
          name: "place_order",
          arguments: { confirmationId: validCfm, acknowledgeOverBudget: true },
        }),
      ]);
      expect(r1.isError).toBeFalsy();
      expect(r2.isError).toBeFalsy();
      const o1 = r1.structuredContent as { idempotentReplay: boolean; order: { id: string } };
      const o2 = r2.structuredContent as { idempotentReplay: boolean; order: { id: string } };
      expect(o1.order.id).toBe(o2.order.id);
      expect([o1.idempotentReplay, o2.idempotentReplay].sort()).toEqual([false, true]);

      // Track and cancel (PLACED -> CANCELLED)
      const tracked = await client.callTool({
        name: "track_order",
        arguments: { orderId: o1.order.id },
      });
      expect((tracked.structuredContent as { status: string }).status).toBe("PLACED");

      const cancelled = await client.callTool({
        name: "cancel_order",
        arguments: { orderId: o1.order.id, reason: "Changed my mind" },
      });
      expect((cancelled.structuredContent as { status: string }).status).toBe("CANCELLED");
    } finally {
      await client.close();
    }
  });
});
