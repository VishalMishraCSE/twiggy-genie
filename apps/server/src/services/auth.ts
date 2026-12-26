import {
  CITY_CENTROIDS,
  TwiggyDomainError,
  generateOpaqueToken,
  hashToken,
  normalizeUserAllergens,
  rupeesToPaise,
  type City,
  type Diet,
  type EvalTokenRequest,
} from "@twiggy/core";
import argon2 from "argon2";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "../db/schema.js";
import { createCsrfToken } from "../lib/csrf.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPgDb = PgDatabase<any, any, any>;

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEFAULT_EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "eval";
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudgetPaise: number | null;
  defaultBudgetRupees: number | null;
}

export function toSafeUser(row: typeof schema.users.$inferSelect): SafeUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    address: row.address,
    city: row.city as City,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: row.allergens,
    defaultBudgetPaise: row.defaultBudgetPaise,
    defaultBudgetRupees:
      row.defaultBudgetPaise !== null ? row.defaultBudgetPaise / 100 : null,
  };
}

export async function createSession(
  db: AnyPgDb,
  userId: string,
  now: Date = new Date(),
): Promise<{ sessionToken: string; csrfToken: string; expiresAt: Date }> {
  const sessionToken = generateOpaqueToken("ses");
  const csrf = createCsrfToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.insert(schema.sessions).values({
    userId,
    tokenHash: hashToken(sessionToken),
    csrfTokenHash: csrf.hash,
    expiresAt,
  });

  return { sessionToken, csrfToken: csrf.raw, expiresAt };
}

export async function signupUser(
  db: AnyPgDb,
  input: {
    email: string;
    password: string;
    name: string;
    city: City;
    address: string;
    lat?: number;
    lng?: number;
    diet: Diet;
    allergens: string[];
    defaultBudgetRupees?: number | null;
  },
  now: Date = new Date(),
) {
  const email = input.email.trim().toLowerCase();
  const existing = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);

  if (existing.length > 0) {
    throw new TwiggyDomainError(
      "CONFLICT",
      "An account with this email already exists.",
      "Log in with this email or choose a different email address.",
    );
  }

  const centroid = CITY_CENTROIDS[input.city];
  const passwordHash = await argon2.hash(input.password, {
    type: argon2.argon2id,
  });
  const normalizedAllergens = normalizeUserAllergens(input.allergens);
  const defaultBudgetPaise =
    input.defaultBudgetRupees !== undefined && input.defaultBudgetRupees !== null
      ? rupeesToPaise(input.defaultBudgetRupees)
      : null;

  const [created] = await db
    .insert(schema.users)
    .values({
      email,
      passwordHash,
      name: input.name.trim(),
      role: "user",
      address: input.address.trim(),
      city: input.city,
      lat: input.lat ?? centroid.lat,
      lng: input.lng ?? centroid.lng,
      diet: input.diet,
      allergens: normalizedAllergens,
      defaultBudgetPaise,
    })
    .returning();

  if (!created) {
    throw new TwiggyDomainError(
      "INTERNAL_ERROR",
      "Failed to create user account.",
      "Retry signup in a moment.",
    );
  }

  const session = await createSession(db, created.id, now);
  return { user: toSafeUser(created), ...session };
}

export async function loginUser(
  db: AnyPgDb,
  input: { email: string; password: string },
  now: Date = new Date(),
) {
  const email = input.email.trim().toLowerCase();
  const [userRow] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);

  if (!userRow) {
    throw new TwiggyDomainError(
      "UNAUTHENTICATED",
      "Invalid email or password.",
      "Check your credentials and try again.",
    );
  }

  const ok = await argon2.verify(userRow.passwordHash, input.password);
  if (!ok) {
    throw new TwiggyDomainError(
      "UNAUTHENTICATED",
      "Invalid email or password.",
      "Check your credentials and try again.",
    );
  }

  const session = await createSession(db, userRow.id, now);
  return { user: toSafeUser(userRow), ...session };
}

export async function authenticateSessionCookie(
  db: AnyPgDb,
  rawSessionToken: string | undefined,
  now: Date = new Date(),
): Promise<{ user: SafeUser; sessionId: string; csrfTokenHash: string } | null> {
  if (!rawSessionToken) return null;
  const tokenHash = hashToken(rawSessionToken);
  const rows = await db
    .select({
      session: schema.sessions,
      user: schema.users,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(
      and(
        eq(schema.sessions.tokenHash, tokenHash),
        isNull(schema.sessions.revokedAt),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) return null;
  if (match.session.expiresAt.getTime() <= now.getTime()) return null;

  return {
    user: toSafeUser(match.user),
    sessionId: match.session.id,
    csrfTokenHash: match.session.csrfTokenHash,
  };
}

export async function revokeSession(
  db: AnyPgDb,
  rawSessionToken: string | undefined,
  now: Date = new Date(),
): Promise<void> {
  if (!rawSessionToken) return;
  await db
    .update(schema.sessions)
    .set({ revokedAt: now })
    .where(eq(schema.sessions.tokenHash, hashToken(rawSessionToken)));
}

export async function updateUserProfile(
  db: AnyPgDb,
  userId: string,
  patch: {
    name?: string;
    address?: string;
    city?: City;
    lat?: number;
    lng?: number;
    diet?: Diet;
    allergens?: string[];
    defaultBudgetRupees?: number | null;
  },
  now: Date = new Date(),
): Promise<SafeUser> {
  const [current] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!current) {
    throw new TwiggyDomainError("NOT_FOUND", "User not found.", "Log in again.");
  }

  const nextCity = patch.city ?? (current.city as City);
  const cityChanged = patch.city !== undefined && patch.city !== current.city;
  const centroid = CITY_CENTROIDS[nextCity];

  const [updated] = await db
    .update(schema.users)
    .set({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.address !== undefined ? { address: patch.address.trim() } : {}),
      ...(patch.city !== undefined ? { city: patch.city } : {}),
      ...(patch.lat !== undefined
        ? { lat: patch.lat }
        : cityChanged
          ? { lat: centroid.lat }
          : {}),
      ...(patch.lng !== undefined
        ? { lng: patch.lng }
        : cityChanged
          ? { lng: centroid.lng }
          : {}),
      ...(patch.diet !== undefined ? { diet: patch.diet } : {}),
      ...(patch.allergens !== undefined
        ? { allergens: normalizeUserAllergens(patch.allergens) }
        : {}),
      ...(patch.defaultBudgetRupees !== undefined
        ? {
            defaultBudgetPaise:
              patch.defaultBudgetRupees === null
                ? null
                : rupeesToPaise(patch.defaultBudgetRupees),
          }
        : {}),
      updatedAt: now,
    })
    .where(eq(schema.users.id, userId))
    .returning();

  if (!updated) {
    throw new TwiggyDomainError("INTERNAL_ERROR", "Failed to update profile.", "Retry.");
  }
  return toSafeUser(updated);
}

export async function createMcpToken(
  db: AnyPgDb,
  userId: string,
  label: string,
  expiresInDays = 30,
  now: Date = new Date(),
) {
  const rawToken = generateOpaqueToken("twg");
  const expiresAt = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(schema.mcpTokens)
    .values({
      userId,
      label: label.trim(),
      tokenHash: hashToken(rawToken),
      expiresAt,
    })
    .returning({
      id: schema.mcpTokens.id,
      label: schema.mcpTokens.label,
      expiresAt: schema.mcpTokens.expiresAt,
      createdAt: schema.mcpTokens.createdAt,
    });

  if (!row) {
    throw new TwiggyDomainError(
      "INTERNAL_ERROR",
      "Failed to create MCP token.",
      "Retry.",
    );
  }
  return { ...row, token: rawToken };
}

export async function listMcpTokens(db: AnyPgDb, userId: string) {
  return db
    .select({
      id: schema.mcpTokens.id,
      label: schema.mcpTokens.label,
      expiresAt: schema.mcpTokens.expiresAt,
      lastUsedAt: schema.mcpTokens.lastUsedAt,
      revokedAt: schema.mcpTokens.revokedAt,
      createdAt: schema.mcpTokens.createdAt,
    })
    .from(schema.mcpTokens)
    .where(eq(schema.mcpTokens.userId, userId))
    .orderBy(desc(schema.mcpTokens.createdAt));
}

export async function revokeMcpToken(
  db: AnyPgDb,
  userId: string,
  tokenId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(schema.mcpTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(schema.mcpTokens.id, tokenId),
        eq(schema.mcpTokens.userId, userId),
        isNull(schema.mcpTokens.revokedAt),
      ),
    )
    .returning({ id: schema.mcpTokens.id });
  return updated.length > 0;
}

export async function authenticateBearerToken(
  db: AnyPgDb,
  rawToken: string | undefined,
  now: Date = new Date(),
): Promise<{ user: SafeUser; tokenId: string } | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const rows = await db
    .select({
      token: schema.mcpTokens,
      user: schema.users,
    })
    .from(schema.mcpTokens)
    .innerJoin(schema.users, eq(schema.mcpTokens.userId, schema.users.id))
    .where(
      and(
        eq(schema.mcpTokens.tokenHash, tokenHash),
        isNull(schema.mcpTokens.revokedAt),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) return null;
  if (match.token.expiresAt.getTime() <= now.getTime()) return null;

  await db
    .update(schema.mcpTokens)
    .set({ lastUsedAt: now })
    .where(eq(schema.mcpTokens.id, match.token.id));

  return { user: toSafeUser(match.user), tokenId: match.token.id };
}

/**
 * Creates a fresh isolated eval user with a default centroid location in `city`
 * and returns a single MCP bearer token usable at `/mcp`.
 */
export async function createEvalUserAndToken(
  db: AnyPgDb,
  profile: EvalTokenRequest,
  now: Date = new Date(),
): Promise<{ token: string; userId: string }> {
  const coords = CITY_CENTROIDS[profile.city];
  const uniqueSuffix = generateOpaqueToken("eval").slice(0, 18);
  const email = `eval.${uniqueSuffix}@twiggy.eval`;
  const randomPassword = generateOpaqueToken("pwd");
  const passwordHash = await argon2.hash(randomPassword, {
    type: argon2.argon2id,
  });
  const normalizedAllergens = normalizeUserAllergens(profile.allergens);
  const defaultBudgetPaise =
    profile.budget !== undefined && profile.budget !== null
      ? rupeesToPaise(profile.budget)
      : null;

  const [userRow] = await db
    .insert(schema.users)
    .values({
      email,
      passwordHash,
      name: `Eval User (${profile.city}, ${profile.diet})`,
      role: "eval",
      address: `${profile.city} City Center (Default Eval Address)`,
      city: profile.city,
      lat: coords.lat,
      lng: coords.lng,
      diet: profile.diet,
      allergens: normalizedAllergens,
      defaultBudgetPaise,
    })
    .returning({ id: schema.users.id });

  if (!userRow) {
    throw new TwiggyDomainError(
      "INTERNAL_ERROR",
      "Failed to provision eval user.",
      "Retry token request.",
    );
  }

  const rawToken = generateOpaqueToken("twg");
  await db.insert(schema.mcpTokens).values({
    userId: userRow.id,
    label: "eval-auto",
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(now.getTime() + DEFAULT_EVAL_TOKEN_TTL_MS),
  });

  return { token: rawToken, userId: userRow.id };
}
