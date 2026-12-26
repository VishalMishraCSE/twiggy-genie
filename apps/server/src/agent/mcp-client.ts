import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

export const SAFE_READ_TOOLS: ReadonlySet<string> = new Set([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "track_order",
  "get_profile",
]);

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
  errorCode?: string;
  summary: string;
  attempts: number;
}

export interface McpToolCallResult {
  isError: boolean;
  data: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  trace: ToolTraceEntry;
}

function summarizeResult(tool: string, ok: boolean, data: Record<string, unknown>): string {
  if (!ok) {
    const code = typeof data.code === "string" ? data.code : "ERROR";
    const msg = typeof data.message === "string" ? data.message : "Tool call failed";
    return `${code}: ${msg}`;
  }
  switch (tool) {
    case "search_restaurants": {
      const list = Array.isArray(data.restaurants) ? data.restaurants : [];
      return `Found ${list.length} open restaurant(s) in ${String(data.city ?? "")}`;
    }
    case "get_menu": {
      const safe = Number(data.safeCount ?? 0);
      const blocked = Number(data.blockedCount ?? 0);
      const rest = data.restaurant as { name?: string } | undefined;
      return `${rest?.name ?? "Menu"}: ${safe} safe, ${blocked} blocked`;
    }
    case "add_to_cart":
    case "update_cart_item":
    case "view_cart": {
      const items = Array.isArray(data.items) ? data.items : [];
      const pricing = data.pricing as { totalRupees?: number } | undefined;
      return `Cart: ${items.length} item(s), total ₹${pricing?.totalRupees ?? 0}`;
    }
    case "preview_order": {
      const pricing = data.pricing as { totalRupees?: number } | undefined;
      return `Preview ${String(data.status ?? "")}: ₹${pricing?.totalRupees ?? 0}`;
    }
    case "place_order": {
      const order = data.order as { id?: string; status?: string } | undefined;
      return `Order ${String(order?.id ?? "").slice(0, 8)} (${String(order?.status ?? "")})`;
    }
    case "track_order":
      return `Order ${String(data.status ?? "")}, ETA ${String(data.etaMinutes ?? "?")} min`;
    case "cancel_order":
      return `Cancelled order ${String(data.id ?? "").slice(0, 8)}`;
    case "get_profile":
      return `Profile: ${String(data.diet ?? "")} in ${String(data.city ?? "")}`;
    default:
      return "OK";
  }
}

export class TwiggyMcpClientSession {
  private readonly client: Client;
  private readonly transport: StreamableHTTPClientTransport;
  private connected = false;

  constructor(
    private readonly mcpUrl: string,
    private readonly bearerToken: string,
    private readonly timeoutMs = 15_000,
  ) {
    this.client = new Client({
      name: "twiggy-genie-agent",
      version: "0.1.0",
    });
    this.transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${bearerToken}`,
        },
      },
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect(this.transport);
    this.connected = true;
  }

  async close(): Promise<void> {
    if (!this.connected) return;
    this.connected = false;
    await this.client.close();
  }

  async callTool(
    tool: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    await this.connect();
    const isSafeRead = SAFE_READ_TOOLS.has(tool);
    const maxAttempts = isSafeRead ? 3 : 1;
    const startMs = Date.now();
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await Promise.race([
          this.client.callTool({ name: tool, arguments: args }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`MCP tool "${tool}" timed out`)), this.timeoutMs),
          ),
        ]);

        const durationMs = Date.now() - startMs;
        if (res.isError) {
          const rawText =
            Array.isArray(res.content) &&
            typeof (res.content[0] as { text?: string } | undefined)?.text === "string"
              ? (res.content[0] as { text: string }).text
              : "{}";
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            parsed = { code: "ERROR", message: rawText };
          }
          const errorCode = typeof parsed.code === "string" ? parsed.code : "ERROR";
          const errorMessage =
            typeof parsed.message === "string" ? parsed.message : "Tool failed.";
          return {
            isError: true,
            data: parsed,
            errorCode,
            errorMessage,
            trace: {
              tool,
              args,
              durationMs,
              ok: false,
              errorCode,
              summary: summarizeResult(tool, false, parsed),
              attempts: attempt,
            },
          };
        }

        const data = (res.structuredContent ?? {}) as Record<string, unknown>;
        return {
          isError: false,
          data,
          trace: {
            tool,
            args,
            durationMs,
            ok: true,
            summary: summarizeResult(tool, true, data),
            attempts: attempt,
          },
        };
      } catch (err) {
        lastError = err;
        if (!isSafeRead || attempt === maxAttempts) break;
        await new Promise((r) => setTimeout(r, 150 * 2 ** (attempt - 1)));
      }
    }

    const durationMs = Date.now() - startMs;
    const msg = lastError instanceof Error ? lastError.message : "MCP transport failure";
    const errPayload = { code: "TRANSPORT_ERROR", message: msg };
    return {
      isError: true,
      data: errPayload,
      errorCode: "TRANSPORT_ERROR",
      errorMessage: msg,
      trace: {
        tool,
        args,
        durationMs,
        ok: false,
        errorCode: "TRANSPORT_ERROR",
        summary: summarizeResult(tool, false, errPayload),
        attempts: maxAttempts,
      },
    };
  }
}
