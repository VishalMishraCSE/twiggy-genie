import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "./helpers.js";

function parseCookies(setCookieHeader: string | string[] | undefined): Record<string, string> {
  const arr = !setCookieHeader ? [] : Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  const map: Record<string, string> = {};
  for (const line of arr) {
    const [pair] = line.split(";");
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    map[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
  }
  return map;
}

describe("auth, CSRF, token revocation, and strict per-user isolation", () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeAll(async () => {
    harness = await createTestHarness();
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("supports signup, login, CSRF enforcement, token CRUD/revocation, and blocks cross-user access", async () => {
    // Signup User A
    const signupA = await harness.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: {
        email: "alice@test.local",
        password: "StrongPassword123!",
        name: "Alice",
        city: "Bengaluru",
        address: "100 Feet Road, Indiranagar",
        diet: "veg",
        allergens: ["peanut"],
        defaultBudgetRupees: 800,
      },
    });
    expect(signupA.statusCode).toBe(201);
    const cookiesA = parseCookies(signupA.headers["set-cookie"]);
    expect(signupA.headers["set-cookie"]?.toString().toLowerCase()).toContain("httponly");
    const csrfA = cookiesA.twiggy_csrf!;
    expect(csrfA).toBeTruthy();

    // Signup User B
    const signupB = await harness.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: {
        email: "bob@test.local",
        password: "StrongPassword456!",
        name: "Bob",
        city: "Bengaluru",
        address: "Koramangala 4th Block",
        diet: "nonveg",
        allergens: [],
        defaultBudgetRupees: 1000,
      },
    });
    expect(signupB.statusCode).toBe(201);
    const cookiesB = parseCookies(signupB.headers["set-cookie"]);
    const csrfB = cookiesB.twiggy_csrf!;

    // CSRF rejection: cookie-authed POST without x-csrf-token must fail 403
    const noCsrf = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: { cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}` },
      payload: { dishId: "D0001", quantity: 1 },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Alice adds D0001 with valid CSRF header
    const addA = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: {
        cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}`,
        "x-csrf-token": csrfA,
      },
      payload: { dishId: "D0001", quantity: 1 },
    });
    expect(addA.statusCode).toBe(200);
    expect(addA.json().items).toHaveLength(1);

    // Bob's cart MUST be empty (isolation)
    const cartB = await harness.app.inject({
      method: "GET",
      url: "/api/cart",
      headers: { cookie: `twiggy_session=${cookiesB.twiggy_session}` },
    });
    expect(cartB.statusCode).toBe(200);
    expect(cartB.json().items).toHaveLength(0);

    // Alice previews and places an order
    const previewA = await harness.app.inject({
      method: "POST",
      url: "/api/orders/preview",
      headers: {
        cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}`,
        "x-csrf-token": csrfA,
      },
      payload: {},
    });
    expect(previewA.statusCode).toBe(200);
    const confirmationIdA = previewA.json().confirmationId as string;
    expect(confirmationIdA).toBeTruthy();

    // Bob tries to use Alice's confirmationId -> CONFIRMATION_INVALID
    const bobAdd = await harness.app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: {
        cookie: `twiggy_session=${cookiesB.twiggy_session}; twiggy_csrf=${csrfB}`,
        "x-csrf-token": csrfB,
      },
      payload: { dishId: "D0001", quantity: 1 },
    });
    expect(bobAdd.statusCode).toBe(200);

    const bobHijack = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        cookie: `twiggy_session=${cookiesB.twiggy_session}; twiggy_csrf=${csrfB}`,
        "x-csrf-token": csrfB,
      },
      payload: { confirmationId: confirmationIdA },
    });
    expect(bobHijack.statusCode).toBe(400);
    expect(bobHijack.json().error.code).toBe("CONFIRMATION_INVALID");

    // Alice places her own order
    const placeA = await harness.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}`,
        "x-csrf-token": csrfA,
      },
      payload: { confirmationId: confirmationIdA },
    });
    expect(placeA.statusCode).toBe(201);
    const orderIdA = placeA.json().order.id as string;

    // Bob CANNOT read, track, cancel, or subscribe to SSE for Alice's order
    const bobRead = await harness.app.inject({
      method: "GET",
      url: `/api/orders/${orderIdA}`,
      headers: { cookie: `twiggy_session=${cookiesB.twiggy_session}` },
    });
    expect(bobRead.statusCode).toBe(404);

    const bobCancel = await harness.app.inject({
      method: "POST",
      url: `/api/orders/${orderIdA}/cancel`,
      headers: {
        cookie: `twiggy_session=${cookiesB.twiggy_session}; twiggy_csrf=${csrfB}`,
        "x-csrf-token": csrfB,
      },
      payload: {},
    });
    expect(bobCancel.statusCode).toBe(404);

    const bobSse = await harness.app.inject({
      method: "GET",
      url: `/api/orders/${orderIdA}/events`,
      headers: { cookie: `twiggy_session=${cookiesB.twiggy_session}` },
    });
    expect(bobSse.statusCode).toBe(404);

    // MCP Bearer token create -> works -> revoke -> 401
    const tokRes = await harness.app.inject({
      method: "POST",
      url: "/api/tokens",
      headers: {
        cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}`,
        "x-csrf-token": csrfA,
      },
      payload: { label: "cursor-dev", expiresInDays: 7 },
    });
    expect(tokRes.statusCode).toBe(201);
    const { id: tokenId, token: rawToken } = tokRes.json() as { id: string; token: string };

    const useToken = await harness.app.inject({
      method: "GET",
      url: "/api/profile",
      headers: { authorization: `Bearer ${rawToken}` },
    });
    expect(useToken.statusCode).toBe(200);
    expect(useToken.json().user.email).toBe("alice@test.local");

    // Bob cannot revoke Alice's token
    const bobRevoke = await harness.app.inject({
      method: "DELETE",
      url: `/api/tokens/${tokenId}`,
      headers: {
        cookie: `twiggy_session=${cookiesB.twiggy_session}; twiggy_csrf=${csrfB}`,
        "x-csrf-token": csrfB,
      },
    });
    expect(bobRevoke.statusCode).toBe(404);

    // Alice revokes her token -> immediately rejected
    const revokeA = await harness.app.inject({
      method: "DELETE",
      url: `/api/tokens/${tokenId}`,
      headers: {
        cookie: `twiggy_session=${cookiesA.twiggy_session}; twiggy_csrf=${csrfA}`,
        "x-csrf-token": csrfA,
      },
    });
    expect(revokeA.statusCode).toBe(200);

    const revokedUse = await harness.app.inject({
      method: "GET",
      url: "/api/profile",
      headers: { authorization: `Bearer ${rawToken}` },
    });
    expect(revokedUse.statusCode).toBe(401);

    // Login works with argon2id password verification
    const loginRes = await harness.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "alice@test.local", password: "StrongPassword123!" },
    });
    expect(loginRes.statusCode).toBe(200);
  });
});
