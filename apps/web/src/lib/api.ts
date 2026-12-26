export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:4000";

function getCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly nextStep: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrf = getCookie("twiggy_csrf");
    if (csrf && !headers.has("X-CSRF-Token")) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; nextStep?: string } } = {};
    try {
      payload = await res.json();
    } catch {
      // ignore non-json error body
    }
    throw new ApiClientError(
      payload.error?.code ?? "HTTP_ERROR",
      payload.error?.message ?? `Request failed (${res.status})`,
      payload.error?.nextStep ?? "Please try again.",
      res.status,
    );
  }
  return res.json() as Promise<T>;
}

export function getCsrfHeader(): Record<string, string> {
  const csrf = getCookie("twiggy_csrf");
  return csrf ? { "X-CSRF-Token": csrf } : {};
}

export function formatRupees(paise: number): string {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const rem = Math.abs(paise) % 100;
  const sign = paise < 0 ? "-" : "";
  return rem === 0
    ? `${sign}₹${rupees.toLocaleString("en-IN")}`
    : `${sign}₹${rupees.toLocaleString("en-IN")}.${String(rem).padStart(2, "0")}`;
}
