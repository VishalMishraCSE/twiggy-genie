import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  EvalTokenResponseSchema,
  REQUIRED_MCP_TOOL_NAMES,
} from "@twiggy/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness, issueEvalToken } from "./helpers.js";

describe("Brief contract lock (/api/eval/token + /mcp)", () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let baseUrl = "";

  beforeAll(async () => {
    harness = await createTestHarness();
    baseUrl = await harness.app.listen({ port: 0, host: "127.0.0.1" });
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("POST /api/eval/token accepts all 4 diets and returns exact { token }", async () => {
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const) {
      const res = await harness.app.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: {
          diet,
          allergens: diet === "veg" ? ["peanut"] : [],
          city: "Bengaluru",
          budget: 500,
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Object.keys(body)).toEqual(["token"]);
      expect(() => EvalTokenResponseSchema.parse(body)).not.toThrow();
    }

    // Optional/nullable budget allowed
    const nullBudgetRes = await harness.app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "veg", allergens: [], city: "Mumbai", budget: null },
    });
    expect(nullBudgetRes.statusCode).toBe(200);
  });

  it("/mcp rejects missing and invalid bearer tokens with 401", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer totally-invalid-token-1234567890",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(badAuth.status).toBe(401);
  });

  it("exposes all 8 required MCP tools + 2 extras with schemas, annotations, and zero userId args", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    const client = new Client({ name: "contract-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);

      for (const reqTool of REQUIRED_MCP_TOOL_NAMES) {
        expect(names, `Missing required tool: ${reqTool}`).toContain(reqTool);
      }
      expect(names).toContain("update_cart_item");
      expect(names).toContain("get_profile");

      for (const tool of tools) {
        expect(tool.description?.length).toBeGreaterThan(20);
        expect(tool.inputSchema).toBeDefined();
        expect(tool.outputSchema).toBeDefined();
        expect(tool.annotations).toBeDefined();
        // SECURITY: never accept userId from tool arguments
        const props = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
        expect(props).not.toHaveProperty("userId");
        expect(props).not.toHaveProperty("user_id");
      }

      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(byName.get("search_restaurants")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("get_menu")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("view_cart")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("track_order")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("get_profile")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("place_order")?.annotations?.destructiveHint).toBe(true);
      expect(byName.get("cancel_order")?.annotations?.destructiveHint).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("supports 2025-era stateless MCP clients (raw initialize & tools/list without 2026 _meta envelope)", async () => {
    const token = await issueEvalToken(harness.app, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });

    const initRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "legacy-client", version: "1.0.0" },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const initText = await initRes.text();
    expect(initText).toContain("twiggy-genie-mcp");

    const listRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      }),
    });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    for (const reqTool of REQUIRED_MCP_TOOL_NAMES) {
      expect(listText).toContain(reqTool);
    }
  });
});
