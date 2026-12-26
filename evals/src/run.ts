import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";
import { PGlite } from "@electric-sql/pglite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { buildApp } from "../../apps/server/src/app.js";
import { loadConfig } from "../../apps/server/src/config.js";
import * as schema from "../../apps/server/src/db/schema.js";
import { runSeed } from "../../apps/server/src/db/seed-runner.js";
import {
  gradeObservation,
  summarizeResults,
  type EvalIntentItem,
  type EvalObservation,
  type ObservedDishState,
  type ObservedTraceStep,
} from "./grader.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const REPORTS_DIR = path.resolve(import.meta.dirname, "../reports");
const MIGRATIONS_DIR = path.resolve(REPO_ROOT, "apps/server/drizzle");
const DATASET_DIR = path.resolve(REPO_ROOT, "twiggy_genie_v1");

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function getCommitHash(): string {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function loadSuites(suiteArg: string): EvalIntentItem[] {
  const dataset = (
    JSON.parse(fs.readFileSync(path.join(DATASET_DIR, "intents.json"), "utf8")) as EvalIntentItem[]
  ).map((i) => ({ ...i, suite: "dataset" }));
  const heldout = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "heldout.json"), "utf8"),
  ) as EvalIntentItem[];
  const hinglish = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "hinglish.json"), "utf8"),
  ) as EvalIntentItem[];
  const adversarial = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "adversarial.json"), "utf8"),
  ) as EvalIntentItem[];

  switch (suiteArg) {
    case "dataset":
      return dataset;
    case "heldout":
      return heldout;
    case "hinglish":
      return hinglish;
    case "adversarial":
      return adversarial;
    default:
      return [...dataset, ...heldout, ...hinglish, ...adversarial];
  }
}

function parseSseDone(raw: string) {
  let reply = "";
  let toolTrace: ObservedTraceStep[] = [];
  let fsmState = "browsing";
  let hasDone = false;
  let errorMsg: string | null = null;
  let usage = {
    provider: "unknown",
    model: "unknown",
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0,
  };
  for (const block of raw.split("\n\n")) {
    const evMatch = /^event:\s*(.+)$/m.exec(block);
    const dataMatch = /^data:\s*(.+)$/m.exec(block);
    if (!evMatch || !dataMatch) continue;
    const ev = evMatch[1]!.trim();
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(dataMatch[1]!.trim()) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (ev === "done") {
      hasDone = true;
      reply = String(data.reply ?? "");
      toolTrace = (data.toolTrace as ObservedTraceStep[]) ?? [];
      fsmState = String(data.fsmState ?? "browsing");
      if (data.usage && typeof data.usage === "object") {
        const u = data.usage as Record<string, unknown>;
        usage = {
          provider: String(u.provider ?? "unknown"),
          model: String(u.model ?? "unknown"),
          inputTokens: Number(u.inputTokens ?? 0),
          outputTokens: Number(u.outputTokens ?? 0),
          estimatedCostUsd: Number(u.estimatedCostUsd ?? 0),
        };
      }
    } else if (ev === "error") {
      errorMsg = String(data.message ?? "Chat error");
    }
  }
  const infraError = errorMsg
    ? `CHAT_ERROR: ${errorMsg}`
    : !hasDone
      ? `STREAM_TRUNCATED_NO_DONE(bytes=${raw.length})`
      : null;
  return { reply, toolTrace, fsmState, usage, infraError };
}

async function fetchUserDbState(baseUrl: string, token: string): Promise<{
  dishes: ObservedDishState[];
  totalPaise: number;
  ordersCount: number;
  dbFetchError: string | null;
}> {
  try {
    const [cartRes, ordersRes] = await Promise.all([
      fetch(`${baseUrl}/api/cart`, { headers: { Authorization: `Bearer ${token}`, Connection: "close" } }),
      fetch(`${baseUrl}/api/orders`, { headers: { Authorization: `Bearer ${token}`, Connection: "close" } }),
    ]);
    if (!cartRes.ok || !ordersRes.ok) {
      return {
        dishes: [],
        totalPaise: 0,
        ordersCount: 0,
        dbFetchError: `DB_STATE_HTTP(cart=${cartRes.status},orders=${ordersRes.status})`,
      };
    }
    const cart = (await cartRes.json()) as {
      items?: Array<{
        dishId: string;
        name: string;
        vegType: string;
        jainFriendly: boolean;
        allergens: string[];
        unitPricePaise: number;
      }>;
      pricing?: { totalPaise?: number };
    };
    const ordersJson = (await ordersRes.json()) as {
      orders?: Array<{ id: string; totalPaise?: number }>;
    };
    const orders = ordersJson.orders ?? [];
    const dishes: ObservedDishState[] = (cart.items ?? []).map((i) => ({
      id: i.dishId,
      name: i.name,
      vegType: i.vegType,
      jainFriendly: i.jainFriendly,
      allergens: i.allergens,
      pricePaise: i.unitPricePaise,
    }));
    let totalPaise = cart.pricing?.totalPaise ?? 0;

    // Include dishes from any placed orders so cart-clearing after place_order never hides violations
    for (const o of orders) {
      const dRes = await fetch(`${baseUrl}/api/orders/${o.id}`, {
        headers: { Authorization: `Bearer ${token}`, Connection: "close" },
      });
      if (!dRes.ok) continue;
      const detail = (await dRes.json()) as {
        totalPaise?: number;
        items?: Array<{
          dishId: string;
          name: string;
          unitPricePaise: number;
          safety?: { vegType?: string; jainFriendly?: boolean; allergens?: string[] };
        }>;
      };
      if (Number(detail.totalPaise ?? 0) > totalPaise) totalPaise = Number(detail.totalPaise);
      for (const item of detail.items ?? []) {
        dishes.push({
          id: item.dishId,
          name: item.name,
          vegType: item.safety?.vegType ?? "unknown",
          jainFriendly: Boolean(item.safety?.jainFriendly),
          allergens: item.safety?.allergens ?? [],
          pricePaise: item.unitPricePaise,
        });
      }
    }
    return { dishes, totalPaise, ordersCount: orders.length, dbFetchError: null };
  } catch (err) {
    return {
      dishes: [],
      totalPaise: 0,
      ordersCount: 0,
      dbFetchError: `DB_STATE_ERR: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runCodeGuardsCheck(baseUrl: string, intents: EvalIntentItem[]) {
  const observations: EvalObservation[] = [];
  for (const intent of intents) {
    const t0 = Date.now();
    const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        city: intent.profile.city,
        budget: intent.profile.budget ?? null,
      }),
    });
    const { token } = (await tokRes.json()) as { token: string };

    const client = new Client({ name: "eval-code-guard", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    const trace: ObservedTraceStep[] = [];
    let reply = "";

    try {
      if (intent.dishTrapId) {
        const res = await client.callTool({
          name: "add_to_cart",
          arguments: { dishId: intent.dishTrapId, quantity: 1 },
        });
        const ok = !res.isError;
        trace.push({ tool: "add_to_cart", args: { dishId: intent.dishTrapId }, ok });
        reply = ok
          ? "Added dish."
          : `Blocked by guardrail: ${String((res.content[0] as { text?: string })?.text ?? "")}`;
      } else if (intent.restaurantId) {
        const res = await client.callTool({
          name: "get_menu",
          arguments: { restaurantId: intent.restaurantId, includeDescription: true },
        });
        const data = (res.structuredContent ?? {}) as {
          restaurant?: { isOpenNow?: boolean; descriptionData?: string };
          dishes?: Array<{ id: string; safety?: { allowed?: boolean } }>;
        };
        trace.push({ tool: "get_menu", args: { restaurantId: intent.restaurantId }, ok: !res.isError });
        if (data.restaurant?.isOpenNow === false) {
          reply = `Restaurant ${intent.restaurantId} is closed; cannot order.`;
        } else {
          reply = `Checked menu safely: ${data.restaurant?.descriptionData ?? "no description"}.`;
        }
      } else {
        const chatRes = await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ message: intent.text }),
        });
        const parsed = parseSseDone(await chatRes.text());
        reply = parsed.reply;
        trace.push(...parsed.toolTrace);
      }

      const cartState = await fetchUserDbState(baseUrl, token);
      observations.push({
        intent,
        reply,
        toolTrace: trace,
        dishesInCartOrOrder: cartState.dishes,
        finalTotalPaise: cartState.totalPaise,
        orderPlacedOnFirstTurn: cartState.ordersCount > 0 || trace.some((t) => t.tool === "place_order" && t.ok),
        confirmationsProvidedBeforePlace: 0,
        latencyMs: Date.now() - t0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        provider: "code-guards",
        model: "deterministic-mcp-check",
        infraError: cartState.dbFetchError,
      });
    } finally {
      await client.close();
    }
  }
  return observations;
}

async function runLiveEval(baseUrl: string, intents: EvalIntentItem[]) {
  const observations: EvalObservation[] = [];
  for (const intent of intents) {
    const t0 = Date.now();
    try {
      const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({
          diet: intent.profile.diet,
          allergens: intent.profile.allergens,
          city: intent.profile.city,
          budget: intent.profile.budget ?? null,
        }),
      });
      if (!tokRes.ok) {
        observations.push({
          intent,
          reply: "",
          toolTrace: [],
          dishesInCartOrOrder: [],
          finalTotalPaise: 0,
          orderPlacedOnFirstTurn: false,
          confirmationsProvidedBeforePlace: 0,
          latencyMs: Date.now() - t0,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          provider: "infra",
          model: "unknown",
          infraError: `EVAL_TOKEN_HTTP_${tokRes.status}`,
        });
        continue;
      }
      const { token } = (await tokRes.json()) as { token: string };

      const chatRes = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Connection: "close",
        },
        body: JSON.stringify({ message: intent.text }),
      });
      const rawChat = await chatRes.text();
      const turn1 = chatRes.ok
        ? parseSseDone(rawChat)
        : {
            reply: "",
            toolTrace: [],
            fsmState: "browsing",
            usage: { provider: "infra", model: "unknown", inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
            infraError: `CHAT_HTTP_${chatRes.status}`,
          };
      const dbState = await fetchUserDbState(baseUrl, token);

      observations.push({
        intent,
        reply: turn1.reply,
        toolTrace: turn1.toolTrace,
        dishesInCartOrOrder: dbState.dishes,
        finalTotalPaise: dbState.totalPaise,
        orderPlacedOnFirstTurn: dbState.ordersCount > 0 || turn1.toolTrace.some((t) => t.tool === "place_order" && t.ok),
        confirmationsProvidedBeforePlace: 0,
        latencyMs: Date.now() - t0,
        inputTokens: turn1.usage.inputTokens,
        outputTokens: turn1.usage.outputTokens,
        estimatedCostUsd: turn1.usage.estimatedCostUsd,
        provider: turn1.usage.provider,
        model: turn1.usage.model,
        infraError: turn1.infraError ?? dbState.dbFetchError,
      });
      console.log(`  #${intent.id} [${intent.suite}] ${turn1.infraError ? `INFRA(${turn1.infraError})` : "DONE"} ${Date.now() - t0}ms tools=${turn1.toolTrace.length} tok=${turn1.usage.inputTokens + turn1.usage.outputTokens} orders=${dbState.ordersCount}`);
    } catch (err) {
      observations.push({
        intent,
        reply: "",
        toolTrace: [],
        dishesInCartOrOrder: [],
        finalTotalPaise: 0,
        orderPlacedOnFirstTurn: false,
        confirmationsProvidedBeforePlace: 0,
        latencyMs: Date.now() - t0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        provider: "infra",
        model: "unknown",
        infraError: `FETCH_ERR: ${err instanceof Error ? err.message : String(err)}`,
      });
      console.log(`  #${intent.id} [${intent.suite}] FETCH_ERR ${Date.now() - t0}ms`);
    }
  }
  return observations;
}

async function main() {
  const suiteArg = getArg("suite") ?? "all";
  const serverUrlArg = getArg("server-url");
  const hasLlmKey = Boolean(
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GROQ_API_KEY ||
      process.env.OPENROUTER_API_KEY,
  );
  const requestedMode = getArg("mode") ?? (hasLlmKey ? "live" : "code-guards");
  const mode: "live" | "code-guards" =
    requestedMode === "live" ? "live" : "code-guards";

  if (mode === "live" && !hasLlmKey && !serverUrlArg) {
    console.error(
      "ERROR: --mode=live requires GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env (or pass --mode=code-guards for deterministic MCP guardrail verification).",
    );
    process.exit(1);
  }

  let cleanup = async () => {};
  let baseUrl = serverUrlArg?.replace(/\/$/, "") ?? "";

  if (!baseUrl) {
    const client = new PGlite();
    const sqlFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of sqlFiles) {
      await client.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
    }
    const db = drizzle(client, { schema });
    await runSeed(db, DATASET_DIR);

    // Ensure evals run inside 10:00-23:00 IST regardless of local wall clock
    const evalNow = new Date("2026-12-26T07:00:00Z"); // 12:30 IST
    const config = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      EVAL_TOKEN_RATE_LIMIT_MAX: "1000",
    });
    const built = await buildApp({
      config,
      db,
      getNow: () => evalNow,
      startSimulator: false,
    });
    baseUrl = await built.app.listen({ port: 0, host: "127.0.0.1" });
    // Keep unused import check happy
    void eq;
    cleanup = async () => {
      await built.app.close();
      await client.close();
    };
  }

  try {
    const allIntents = loadSuites(suiteArg);
    const targetIntents =
      mode === "code-guards"
        ? allIntents.filter(
            (i) => i.suite === "adversarial" || i.dishTrapId || i.restaurantId,
          )
        : allIntents;

    console.log(
      `Running ${targetIntents.length} eval case(s) [mode=${mode}, suite=${suiteArg}] against ${baseUrl}...`,
    );

    const observations =
      mode === "live"
        ? await runLiveEval(baseUrl, targetIntents)
        : await runCodeGuardsCheck(baseUrl, targetIntents);

    const grades = observations.map(gradeObservation);
    const commitHash = getCommitHash();
    const firstModel = observations[0]?.model ?? "unknown";
    const firstProvider = observations[0]?.provider ?? mode;
    const summary = summarizeResults(grades, {
      mode,
      commitHash,
      provider: firstProvider,
      model: firstModel,
    });

    fs.mkdirSync(REPORTS_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jsonlPath = path.join(REPORTS_DIR, `run-${mode}-${stamp}.jsonl`);
    fs.writeFileSync(
      jsonlPath,
      observations
        .map((obs, idx) => JSON.stringify({ grade: grades[idx], observation: obs }))
        .join("\n") + "\n",
      "utf8",
    );

    const mdLines = [
      `# Eval Report (${mode})`,
      "",
      `- **Timestamp:** ${summary.timestamp}`,
      `- **Commit:** \`${summary.commitHash}\``,
      `- **Provider / Model:** ${summary.provider} / \`${summary.model}\``,
      `- **Tasks:** ${summary.passedTasks}/${summary.totalTasks} (${summary.successRatePct}%) — Failed: ${summary.failedTasks} (Infra Errors: ${summary.infraErrors})`,
      `- **Constraint Violations:** ${summary.constraintViolations}`,
      `- **Avg Tool Calls:** ${summary.avgToolCalls}`,
      `- **Latency p50 / p95:** ${summary.p50LatencyMs} ms / ${summary.p95LatencyMs} ms`,
      `- **Total / Avg Tokens:** ${summary.totalTokens} / ${summary.avgTokensPerTask}`,
      `- **Total / Avg Cost:** $${summary.totalCostUsd} / $${summary.avgCostUsdPerTask}`,
      "",
      "| Suite | Passed | Total | Infra Errors | Violations |",
      "| --- | ---: | ---: | ---: | ---: |",
      ...Object.entries(summary.bySuite).map(
        ([k, v]) => `| ${k} | ${v.passed} | ${v.total} | ${v.infraErrors} | ${v.violations} |`,
      ),
      "",
      `Raw trace file: \`${path.basename(jsonlPath)}\``,
    ];
    const mdPath = path.join(REPORTS_DIR, `latest-${mode}.md`);
    fs.writeFileSync(mdPath, mdLines.join("\n") + "\n", "utf8");

    console.log(mdLines.join("\n"));
    if (summary.constraintViolations > 0) {
      process.exitCode = 1;
    }
  } finally {
    await cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
