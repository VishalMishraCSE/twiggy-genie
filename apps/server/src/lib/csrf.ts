import { generateOpaqueToken, hashToken, verifyTokenHash } from "@twiggy/core";

export const SESSION_COOKIE_NAME = "twiggy_session";
export const CSRF_COOKIE_NAME = "twiggy_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function createCsrfToken(): { raw: string; hash: string } {
  const raw = generateOpaqueToken("csrf");
  return { raw, hash: hashToken(raw) };
}

export function verifyCsrfPair(
  headerToken: string | undefined,
  cookieToken: string | undefined,
  storedHash: string,
): boolean {
  if (!headerToken || !cookieToken) return false;
  if (headerToken !== cookieToken) return false;
  return verifyTokenHash(headerToken, storedHash);
}
