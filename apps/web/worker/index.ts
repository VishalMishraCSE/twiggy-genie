interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
}

const API_PREFIXES = ["/api/", "/mcp", "/health", "/ready"];

const WEB_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://api.open-meteo.com; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function withSecurityHeaders(res: Response, requestId: string): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(WEB_SECURITY_HEADERS)) {
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  if (!out.headers.has("X-Request-Id")) out.headers.set("X-Request-Id", requestId);
  return out;
}

function shouldProxyToApi(pathname: string): boolean {
  return API_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));
}

function rewriteNextRscPath(pathname: string): string | null {
  const idx = pathname.indexOf("/__next.");
  if (idx === -1 || !pathname.endsWith(".txt")) return null;
  const prefix = pathname.slice(0, idx + 1);
  const rest = pathname.slice(idx + 1, -4);
  if (!rest.startsWith("__next.")) return null;
  const parts = rest.slice("__next.".length).split(".");
  if (parts.length < 2) return null;
  return `${prefix}__next.${parts.join("/")}.txt`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

    // Same-origin proxy to twiggy-genie-api so cookies/CSRF stay 1st-party in Incognito
    // and never leak raw Cloudflare HTML error pages on JSON API routes.
    if (shouldProxyToApi(url.pathname)) {
      try {
        const req = new Request(request);
        req.headers.set("X-Request-Id", requestId);
        const apiRes = await env.API.fetch(req);
        const ct = apiRes.headers.get("content-type") ?? "";
        if (apiRes.status >= 500 && ct.includes("text/html")) {
          return withSecurityHeaders(
            Response.json(
              {
                error: {
                  code: "INTERNAL_ERROR",
                  message: "The API is temporarily busy. Please try again in a few seconds.",
                  nextStep: "Wait a moment and retry, or check /health.",
                  requestId,
                },
              },
              { status: 503, headers: { "Retry-After": "3" } },
            ),
            requestId,
          );
        }
        return withSecurityHeaders(apiRes, requestId);
      } catch {
        return withSecurityHeaders(
          Response.json(
            {
              error: {
                code: "INTERNAL_ERROR",
                message: "Unable to reach the Twiggy API right now.",
                nextStep: "Retry in a few seconds.",
                requestId,
              },
            },
            { status: 503, headers: { "Retry-After": "3" } },
          ),
          requestId,
        );
      }
    }

    const safeAssetFetch = async (targetReq: Request): Promise<Response> => {
      try {
        return withSecurityHeaders(await env.ASSETS.fetch(targetReq), requestId);
      } catch {
        return withSecurityHeaders(
          new Response("Service temporarily unavailable. Please retry in a few seconds.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "3" },
          }),
          requestId,
        );
      }
    };

    const parts = url.pathname.split("/").filter(Boolean);

    if (parts[0] === "orders" && parts.length === 2 && parts[1] !== "view" && !parts[1]!.includes(".")) {
      const target = new URL("/orders/view/index.html", url.origin);
      return safeAssetFetch(new Request(target.toString(), request));
    }
    if (parts[0] === "group" && parts.length === 2 && parts[1] !== "view" && !parts[1]!.includes(".")) {
      const target = new URL("/group/view/index.html", url.origin);
      return safeAssetFetch(new Request(target.toString(), request));
    }

    const rscRewrite = rewriteNextRscPath(url.pathname);
    if (rscRewrite) {
      const direct = await safeAssetFetch(request);
      if (direct.status !== 404) return direct;
      const target = new URL(`${rscRewrite}${url.search}`, url.origin);
      return safeAssetFetch(new Request(target.toString(), request));
    }

    return safeAssetFetch(request);
  },
};
