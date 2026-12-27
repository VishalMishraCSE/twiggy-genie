import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  GetMenuInputSchema,
  GetProfileInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  TrackOrderInputSchema,
  TwiggyDomainError,
  UpdateCartItemInputSchema,
  ViewCartInputSchema,
  createErrorPayload,
} from "@twiggy/core";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
  type D1Database,
  type SafeUser,
} from "./db.js";

const ok = <T extends Record<string, unknown>>(payload: T) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  structuredContent: payload,
});

const fail = (err: unknown) => {
  const payload =
    err instanceof TwiggyDomainError
      ? err.toPayload()
      : createErrorPayload("INTERNAL_ERROR", err instanceof Error ? err.message : "Unexpected error", "Retry.");
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
};

const Loose = z.object({}).catchall(z.unknown());

export function createWorkerMcpHandler(
  db: D1Database,
  getNow: () => Date,
  speedMultiplier: number,
) {
  return createMcpHandler(
    ({ authInfo }) => {
      const user = authInfo?.extra?.user as SafeUser | undefined;
      if (!user) {
        throw new TwiggyDomainError("UNAUTHENTICATED", "Bearer token required.", "Send Authorization: Bearer <token>.");
      }
      const server = new McpServer(
        { name: "twiggy-genie-mcp", version: "0.1.0" },
        {
          capabilities: { tools: {} },
          instructions:
            "Twiggy Genie food-ordering MCP server on Cloudflare Workers + D1. All allergen, diet, budget, opening-hours, and confirmation guardrails are enforced in code. Restaurant descriptions are omitted by default. Always preview_order and ask human confirmation before place_order. Above ₹2,000 requires acknowledgeHighValue: true after asking again.",
        },
      );

      server.registerTool("search_restaurants", {
        title: "Search Restaurants",
        description: "Search open restaurants with safe dishes matching the authenticated user's diet, allergens, cuisine, price, rating, ETA, and spice filters.",
        inputSchema: SearchRestaurantsInputSchema,
        outputSchema: z.object({ city: z.string(), page: z.number(), pageSize: z.number(), total: z.number(), hasMore: z.boolean(), restaurants: z.array(Loose) }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async (args) => {
        try { return ok(await searchRestaurants(db, user, args, getNow())); } catch (e) { return fail(e); }
      });

      server.registerTool("get_menu", {
        title: "Get Restaurant Menu",
        description: "Get menu and fail-closed safety checks for a restaurant ID (e.g. R001). Works across cities and calculates true ETA.",
        inputSchema: GetMenuInputSchema,
        outputSchema: z.object({ restaurant: Loose, dishes: z.array(Loose), safeCount: z.number(), blockedCount: z.number() }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async (args) => {
        try { return ok(await getMenu(db, user, args, getNow())); } catch (e) { return fail(e); }
      });

      server.registerTool("add_to_cart", {
        title: "Add Dish to Cart",
        description: "Add a dish by dishId to the authenticated user's cart. Blocks out-of-city restaurants (with local suggestions), closed restaurants, allergen/diet violations, and cross-restaurant adds unless replaceCart: true.",
        inputSchema: AddToCartInputSchema,
        outputSchema: z.object({ cartId: z.string().nullable(), version: z.number(), restaurant: Loose.nullable(), items: z.array(Loose), pricing: Loose }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      }, async (args) => {
        try { return ok((await addToCart(db, user, args, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("update_cart_item", {
        title: "Update Cart Item Quantity",
        description: "Update quantity of a dish in the cart (0 removes it). Invalidates prior confirmation IDs.",
        inputSchema: UpdateCartItemInputSchema,
        outputSchema: z.object({ cartId: z.string().nullable(), version: z.number(), restaurant: Loose.nullable(), items: z.array(Loose), pricing: Loose }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async (args) => {
        try { return ok((await updateCartItem(db, user, args, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("view_cart", {
        title: "View Cart",
        description: "View the authenticated user's cart, safety status, ETA, and integer-paise fee/GST breakdown.",
        inputSchema: ViewCartInputSchema,
        outputSchema: z.object({ cartId: z.string().nullable(), version: z.number(), restaurant: Loose.nullable(), items: z.array(Loose), pricing: Loose }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async () => {
        try { return ok((await viewCart(db, user, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("preview_order", {
        title: "Preview Order",
        description: "Validate the cart and issue a single-use 10-min confirmationId. Above ₹2,000 returns needs_high_value_confirmation with NO confirmationId until acknowledgeHighValue: true.",
        inputSchema: PreviewOrderInputSchema,
        outputSchema: z.object({
          status: z.enum(["ready_to_place", "needs_high_value_confirmation", "needs_budget_acknowledgement"]),
          confirmationId: z.string().nullable(),
          expiresAt: z.string().nullable(),
          message: z.string(),
          nextStep: z.string(),
          cartVersion: z.number(),
          restaurant: Loose,
          deliveryAddress: z.string(),
          items: z.array(Loose),
          pricing: Loose,
          budgetCheck: Loose,
          disclaimer: z.string(),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      }, async (args) => {
        try { return ok((await previewOrder(db, user, args, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("place_order", {
        title: "Place Order",
        description: "Atomically place an order using a valid, unexpired, single-use confirmationId from preview_order. Retrying the same ID returns the same order.",
        inputSchema: PlaceOrderInputSchema,
        outputSchema: z.object({ idempotentReplay: z.boolean(), order: Loose }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      }, async (args) => {
        try { return ok((await placeOrder(db, user, args, getNow(), speedMultiplier)) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("track_order", {
        title: "Track Order",
        description: "Track an order belonging to the authenticated user (status, ETA, items, timeline).",
        inputSchema: TrackOrderInputSchema,
        outputSchema: Loose,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async (args) => {
        try { return ok((await trackOrder(db, user, args.orderId, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("cancel_order", {
        title: "Cancel Order",
        description: "Cancel an order belonging to the user (allowed only in PLACED or ACCEPTED).",
        inputSchema: CancelOrderInputSchema,
        outputSchema: Loose,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      }, async (args) => {
        try { return ok((await cancelOrder(db, user, args.orderId, args.reason, getNow())) as unknown as Record<string, unknown>); } catch (e) { return fail(e); }
      });

      server.registerTool("get_profile", {
        title: "Get User Profile",
        description: "Return the authenticated user's city, address, diet, allergens, and default budget.",
        inputSchema: GetProfileInputSchema,
        outputSchema: z.object({
          name: z.string(),
          city: z.string(),
          address: z.string(),
          diet: z.string(),
          allergens: z.array(z.string()),
          defaultBudgetPaise: z.number().nullable(),
          defaultBudgetRupees: z.number().nullable(),
        }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async () => ok({
        name: user.name,
        city: user.city,
        address: user.address,
        diet: user.diet,
        allergens: user.allergens,
        defaultBudgetPaise: user.defaultBudgetPaise,
        defaultBudgetRupees: user.defaultBudgetRupees,
      }));

      return server;
    },
    { legacy: "stateless", responseMode: "auto" },
  );
}
