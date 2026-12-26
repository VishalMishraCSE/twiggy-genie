import { TwiggyDomainError } from "@twiggy/core";
import type { FastifyRequest } from "fastify";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  verifyCsrfPair,
} from "../lib/csrf.js";
import {
  authenticateBearerToken,
  authenticateSessionCookie,
  type AnyPgDb,
  type SafeUser,
} from "../services/auth.js";

export function extractBearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || undefined;
}

export interface AuthContext {
  user: SafeUser;
  via: "bearer" | "cookie";
  sessionId?: string;
  tokenId?: string;
  csrfTokenHash?: string;
}

export async function resolveAuthContext(
  db: AnyPgDb,
  request: FastifyRequest,
  now: Date,
): Promise<AuthContext | null> {
  const bearer = extractBearerToken(request.headers.authorization);
  if (bearer) {
    const auth = await authenticateBearerToken(db, bearer, now);
    if (!auth) return null;
    return { user: auth.user, via: "bearer", tokenId: auth.tokenId };
  }

  const sessionToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (sessionToken) {
    const auth = await authenticateSessionCookie(db, sessionToken, now);
    if (!auth) return null;
    return {
      user: auth.user,
      via: "cookie",
      sessionId: auth.sessionId,
      csrfTokenHash: auth.csrfTokenHash,
    };
  }
  return null;
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function requireAuthenticatedUser(
  db: AnyPgDb,
  request: FastifyRequest,
  now: Date,
  allowedOrigins: ReadonlyArray<string>,
  requireCsrf = true,
): Promise<AuthContext> {
  const ctx = await resolveAuthContext(db, request, now);
  if (!ctx) {
    throw new TwiggyDomainError(
      "UNAUTHENTICATED",
      "Authentication required.",
      "Log in or pass a valid Authorization: Bearer <token> header.",
    );
  }

  if (requireCsrf && ctx.via === "cookie" && STATE_CHANGING_METHODS.has(request.method)) {
    const origin = request.headers.origin;
    if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
      throw new TwiggyDomainError(
        "FORBIDDEN",
        "Request origin is not allowed.",
        "Submit requests from the authorized Twiggy web app.",
      );
    }
    const headerToken = request.headers[CSRF_HEADER_NAME] as string | undefined;
    const cookieToken = request.cookies?.[CSRF_COOKIE_NAME];
    if (!ctx.csrfTokenHash || !verifyCsrfPair(headerToken, cookieToken, ctx.csrfTokenHash)) {
      throw new TwiggyDomainError(
        "FORBIDDEN",
        "Missing or invalid CSRF token.",
        "Include the x-csrf-token header matching your twiggy_csrf cookie.",
      );
    }
  }

  return ctx;
}
