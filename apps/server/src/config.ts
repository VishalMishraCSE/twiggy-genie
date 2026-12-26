import { z } from "zod";

const BoolFlagSchema = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === "" ? true : v === "true" || v === "1"));

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  APP_ORIGIN: z.string().default("http://localhost:3000"),
  COOKIE_SECRET: z
    .string()
    .min(16)
    .default("dev-only-cookie-secret-change-me-in-production"),
  CSRF_SECRET: z
    .string()
    .min(16)
    .default("dev-only-csrf-secret-change-me-in-production"),
  DELIVERY_SPEED_KMH: z.coerce.number().finite().positive().default(25),
  ROAD_DISTANCE_FACTOR: z.coerce.number().finite().positive().default(1.3),
  SIMULATOR_SPEED_MULTIPLIER: z.coerce.number().finite().positive().default(1),
  SIM_CLOCK_ISO: z.string().optional(),
  EVAL_TOKEN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  EVAL_TOKEN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  MENU_CACHE_TTL_MS: z.coerce.number().int().min(0).default(60_000),
  GENIE_MCP_BASE_URL: z.string().optional(),
  LLM_PRIMARY_PROVIDER: z.enum(["google", "groq", "openrouter"]).default("google"),
  LLM_PRIMARY_MODEL: z.string().default("gemini-2.5-flash"),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  LLM_FALLBACK_PROVIDER: z.enum(["google", "groq", "openrouter", "none"]).default("groq"),
  LLM_FALLBACK_MODEL: z.string().default("llama-3.3-70b-versatile"),
  GROQ_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  FEATURE_PREFERENCE_MEMORY: BoolFlagSchema,
  FEATURE_LIVE_TRACKING_SSE: BoolFlagSchema,
  FEATURE_GROUP_ORDER: BoolFlagSchema,
  FEATURE_MEAL_SOLVER: BoolFlagSchema,
  FEATURE_SAFETY_RECEIPT: BoolFlagSchema,
  FEATURE_LATE_RESCUE: BoolFlagSchema,
  FEATURE_HINGLISH: BoolFlagSchema,
  FEATURE_VOICE: BoolFlagSchema,
  FEATURE_WEATHER_SUGGESTIONS: BoolFlagSchema,
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    if (!parsed.data.DATABASE_URL) {
      throw new Error("DATABASE_URL is required in production");
    }
    if (parsed.data.COOKIE_SECRET.startsWith("dev-only-")) {
      throw new Error("COOKIE_SECRET must be set to a random secret in production");
    }
    if (parsed.data.CSRF_SECRET.startsWith("dev-only-")) {
      throw new Error("CSRF_SECRET must be set to a random secret in production");
    }
  }
  return parsed.data;
}
