interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
}

const API_PREFIXES = ["/api/", "/mcp", "/health", "/ready"];

function shouldProxyToApi(pathname: string): boolean {
  return API_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));
}

function rewriteNextRscPath(pathname: string): string | null {
  // Next.js 16 static export emits `__next.<seg>/__PAGE__.txt` (nested dirs),
  // while client-side `<Link>` prefetch requests `__next.<seg>.__PAGE__.txt` (dot-joined).
  const idx = pathname.indexOf("/__next.");
  if (idx === -1 || !pathname.endsWith(".txt")) return null;
  const prefix = pathname.slice(0, idx + 1);
  const rest = pathname.slice(idx + 1, -4); // strip trailing ".txt"
  if (!rest.startsWith("__next.")) return null;
  const parts = rest.slice("__next.".length).split(".");
  if (parts.length < 2) return null;
  return `${prefix}__next.${parts.join("/")}.txt`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Same-origin proxy to twiggy-genie-api so cookies/CSRF work 1st-party in Incognito
    // and /api/eval/token + /mcp work on the single primary web URL as well!
    if (shouldProxyToApi(url.pathname)) {
      return env.API.fetch(request);
    }

    const parts = url.pathname.split("/").filter(Boolean);

    // Rewrite dynamic /orders/:id and /group/:token HTML page requests to static client shells
    if (parts[0] === "orders" && parts.length === 2 && parts[1] !== "view" && !parts[1]!.includes(".")) {
      const target = new URL("/orders/view/index.html", url.origin);
      return env.ASSETS.fetch(new Request(target.toString(), request));
    }
    if (parts[0] === "group" && parts.length === 2 && parts[1] !== "view" && !parts[1]!.includes(".")) {
      const target = new URL("/group/view/index.html", url.origin);
      return env.ASSETS.fetch(new Request(target.toString(), request));
    }

    const rscRewrite = rewriteNextRscPath(url.pathname);
    if (rscRewrite) {
      const direct = await env.ASSETS.fetch(request);
      if (direct.status !== 404) return direct;
      const target = new URL(`${rscRewrite}${url.search}`, url.origin);
      return env.ASSETS.fetch(new Request(target.toString(), request));
    }

    return env.ASSETS.fetch(request);
  },
};
