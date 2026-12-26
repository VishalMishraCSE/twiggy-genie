import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { AppConfig } from "../config.js";

export interface ConfiguredLlm {
  provider: "google" | "groq" | "openrouter";
  modelId: string;
  model: LanguageModel;
}

/** Rough USD per 1M tokens for eval cost tracking (update if provider pricing changes). */
const MODEL_PRICING_PER_MTOK: Record<string, { input: number; output: number }> = {
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-2.5-pro": { input: 1.25, output: 10.0 },
  "gemini-2.0-flash": { input: 0.1, output: 0.4 },
  "llama-3.3-70b-versatile": { input: 0.59, output: 0.79 },
  "llama-3.1-8b-instant": { input: 0.05, output: 0.08 },
};

export function estimateCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const rate = MODEL_PRICING_PER_MTOK[modelId] ?? { input: 0.5, output: 1.5 };
  return Number(
    ((inputTokens * rate.input + outputTokens * rate.output) / 1_000_000).toFixed(6),
  );
}

function buildProviderModel(
  provider: "google" | "groq" | "openrouter",
  modelId: string,
  config: AppConfig,
): ConfiguredLlm | null {
  if (provider === "google") {
    const apiKey = config.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
    if (!apiKey) return null;
    const google = createGoogleGenerativeAI({ apiKey });
    return { provider, modelId, model: google(modelId) };
  }
  if (provider === "groq") {
    const apiKey = config.GROQ_API_KEY?.trim();
    if (!apiKey) return null;
    const groq = createGroq({ apiKey });
    return { provider, modelId, model: groq(modelId) };
  }
  const apiKey = config.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const openrouter = createOpenAICompatible({
    name: "openrouter",
    baseURL: config.OPENROUTER_BASE_URL,
    apiKey,
  });
  return { provider, modelId, model: openrouter.chatModel(modelId) };
}

/** Returns ordered [primary, fallback] LLM candidates based on env vars with present API keys. */
export function resolveLlmCandidates(config: AppConfig): ConfiguredLlm[] {
  const candidates: ConfiguredLlm[] = [];
  const primary = buildProviderModel(
    config.LLM_PRIMARY_PROVIDER,
    config.LLM_PRIMARY_MODEL,
    config,
  );
  if (primary) candidates.push(primary);

  if (config.LLM_FALLBACK_PROVIDER !== "none") {
    const fallback = buildProviderModel(
      config.LLM_FALLBACK_PROVIDER,
      config.LLM_FALLBACK_MODEL,
      config,
    );
    if (
      fallback &&
      !candidates.some(
        (c) => c.provider === fallback.provider && c.modelId === fallback.modelId,
      )
    ) {
      candidates.push(fallback);
    }
  }
  return candidates;
}
