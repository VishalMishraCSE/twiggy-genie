import { z } from "zod";
import {
  CITIES,
  CUISINES,
  DIETS,
  ORDER_STATUSES,
  VEG_TYPES,
} from "./constants.js";
import { TWIGGY_ERROR_CODES } from "./errors.js";

export const DietSchema = z.enum(DIETS);
export const VegTypeSchema = z.enum(VEG_TYPES);
export const CitySchema = z.enum(CITIES);
export const CuisineSchema = z.enum(CUISINES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export const ErrorCodeSchema = z.enum(TWIGGY_ERROR_CODES);

export const ErrorPayloadSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  nextStep: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});

/**
 * REQUIRED CONTRACT: POST /api/eval/token
 * Accepts {"diet","allergens","city","budget"} (budget optional/nullable).
 * Returns {"token":"..."}.
 */
export const EvalTokenRequestSchema = z.object({
  diet: DietSchema,
  allergens: z.array(z.string().min(1)).default([]),
  city: CitySchema,
  budget: z.number().finite().positive().nullable().optional(),
});
export type EvalTokenRequest = z.infer<typeof EvalTokenRequestSchema>;

export const EvalTokenResponseSchema = z.object({
  token: z.string().min(16),
});
export type EvalTokenResponse = z.infer<typeof EvalTokenResponseSchema>;

/** Auth & Profile Schemas */
export const SignupRequestSchema = z.object({
  email: z.string().trim().min(3).max(255).refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
    message: "Invalid email address",
  }),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(120),
  city: CitySchema.default("Bengaluru"),
  address: z.string().trim().min(3).max(300).default("MG Road, Bengaluru"),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string().min(1)).default([]),
  defaultBudgetRupees: z.number().finite().positive().max(100_000).nullable().optional(),
});

export const LoginRequestSchema = z.object({
  email: z.string().trim().min(3).max(255),
  password: z.string().min(1).max(128),
});

export const UpdateProfileRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  address: z.string().trim().min(3).max(300).optional(),
  city: CitySchema.optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string().min(1)).optional(),
  defaultBudgetRupees: z.number().finite().positive().max(100_000).nullable().optional(),
});

export const CreateMcpTokenRequestSchema = z.object({
  label: z.string().trim().min(1).max(80),
  expiresInDays: z.number().int().min(1).max(365).default(30),
});

/** Shared Restaurant & Dish DTOs */
export const DishCheckSummarySchema = z.object({
  allowed: z.boolean(),
  code: ErrorCodeSchema.nullable(),
  blockingReasons: z.array(z.string()),
  disclaimer: z.string(),
});

export const RestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: CitySchema,
  cuisine: CuisineSchema,
  rating: z.number(),
  openHours: z.string(),
  isOpenNow: z.boolean(),
  priceBand: z.number().int().min(1).max(4),
  lat: z.number(),
  lng: z.number(),
  distanceKm: z.number(),
  estimatedEtaMinutes: z.number().int().positive(),
  safeDishCount: z.number().int().nonnegative(),
  minSafePricePaise: z.number().int().nonnegative().nullable(),
  /** Omitted by default to resist prompt injection. Only present when explicitly opted in. */
  descriptionData: z.string().optional(),
});

export const DishItemSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  vegType: VegTypeSchema,
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  pricePaise: z.number().int().nonnegative(),
  priceRupees: z.number(),
  prepMinutes: z.number().int().nonnegative(),
  etaMinutes: z.number().int().positive(),
  rating: z.number(),
  safety: DishCheckSummarySchema,
});

/** MCP Tool Input Schemas (all 8 required + 2 extra) */
export const SearchRestaurantsInputSchema = z.object({
  city: CitySchema.optional(),
  query: z.string().trim().max(120).optional(),
  cuisine: CuisineSchema.optional(),
  vegOnly: z.boolean().optional(),
  maxPriceRupees: z.number().finite().positive().optional(),
  minRating: z.number().finite().min(0).max(5).optional(),
  maxEtaMinutes: z.number().int().positive().max(240).optional(),
  minSpiceLevel: z.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
  openOnly: z.boolean().default(true),
  includeSafeDishesOnly: z.boolean().default(true),
  includeDescription: z.boolean().default(false),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(50).default(15),
});

export const GetMenuInputSchema = z.object({
  restaurantId: z.string().trim().min(1),
  query: z.string().trim().max(120).optional(),
  vegOnly: z.boolean().optional(),
  maxPriceRupees: z.number().finite().positive().optional(),
  minSpiceLevel: z.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
  includeBlocked: z.boolean().default(true),
  includeDescription: z.boolean().default(false),
});

export const AddToCartInputSchema = z.object({
  dishId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  replaceCart: z.boolean().default(false),
});

export const UpdateCartItemInputSchema = z.object({
  dishId: z.string().trim().min(1),
  quantity: z.number().int().min(0).max(50),
});

export const ViewCartInputSchema = z.object({});

export const PreviewOrderInputSchema = z.object({
  acknowledgeHighValue: z.boolean().default(false),
  acknowledgeOverBudget: z.boolean().default(false),
  requestBudgetRupees: z.number().finite().positive().optional(),
});

export const PlaceOrderInputSchema = z.object({
  confirmationId: z.string().trim().min(1),
  acknowledgeOverBudget: z.boolean().default(false),
});

export const TrackOrderInputSchema = z.object({
  orderId: z.string().trim().min(1),
});

export const CancelOrderInputSchema = z.object({
  orderId: z.string().trim().min(1),
  reason: z.string().trim().max(200).optional(),
});

export const GetProfileInputSchema = z.object({});

/** Required MCP Tool Names (contract-tested) */
export const REQUIRED_MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export const EXTRA_MCP_TOOL_NAMES = [
  "update_cart_item",
  "get_profile",
] as const;

export const ALL_MCP_TOOL_NAMES = [
  ...REQUIRED_MCP_TOOL_NAMES,
  ...EXTRA_MCP_TOOL_NAMES,
] as const;
