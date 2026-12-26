import { expect, test } from "@playwright/test";

test.describe("Twiggy Genie full web E2E (desktop + mobile)", () => {
  test("login, browse, S3 Why?, add to cart, G1 chat, S2 solver, S1 group, MCP token", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Order food safely/i })).toBeVisible();

    // Login with seeded veg demo account (Bengaluru, no peanut)
    await page.getByRole("link", { name: /Log in/i }).first().click();
    await page.getByRole("button", { name: /Veg · Bengaluru/i }).click();
    await expect(page.getByRole("heading", { name: /Genie Ordering Assistant/i })).toBeVisible();

    // Browse R007 (Dosa Junction 7) -> S3 Safety Receipt Why? modal on Peanut Chikki
    await page.getByRole("link", { name: "Browse" }).first().click();
    await page.getByText(/Dosa Junction 7/i).click();
    const chikkiRow = page.locator("li", { hasText: "Peanut Chikki" }).first();
    await expect(chikkiRow).toBeVisible();
    await expect(chikkiRow.getByRole("button", { name: "Blocked" })).toBeDisabled();
    await chikkiRow.getByRole("button", { name: "Why?" }).click();
    const dialog = page.getByRole("dialog", { name: /Safety receipt details/i });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/peanut/i);
    await expect(dialog).toContainText(/cross-contamination cannot be ruled out/i);
    await dialog.getByRole("button", { name: "✕" }).click();

    // Switch to R001 (Chaat Hub 1) -> add D0001 Mysore Masala Dosa
    await page.getByText(/Chaat Hub 1/i).click();
    const dosaRow = page.locator("li", { hasText: "Mysore Masala Dosa" }).first();
    await expect(dosaRow).toBeVisible();
    await dosaRow.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText(/Added D0001 to your cart/i)).toBeVisible();

    // Verify Live Cart on Genie Chat page
    await page.getByRole("link", { name: "Genie Chat" }).first().click();
    const cartAside = page.getByRole("complementary", { name: /Live cart/i });
    await expect(cartAside).toContainText("Mysore Masala Dosa");
    await expect(cartAside).toContainText(/Safe check passed/i);

    // S2 Deterministic Meal Solver
    await page.getByRole("link", { name: "Meal Solver" }).first().click();
    await page.getByRole("button", { name: "Find Safe Carts" }).click();
    await expect(page.getByText(/Solver completed in/i)).toBeVisible();

    // S1 Safe Group Order: create share link -> join Priya (jain, dairy) -> D0001 blocked!
    await page.getByRole("link", { name: "Group Order" }).first().click();
    await page.getByRole("button", { name: /Create Expiring Share Link/i }).click();
    await page.waitForURL(/\/group\/(grp_|view\/?\?token=grp_)/);
    await page.getByPlaceholder("Your name").fill("Priya");
    await page.locator("select").first().selectOption("jain");
    await page.getByRole("button", { name: "Join Group" }).click();
    await expect(page.locator("select").nth(1)).toContainText("Priya");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText(/DIET_BLOCKED:.*Priya/i)).toBeVisible();

    // Profile & MCP token generation + revoke
    await page.getByRole("link", { name: "Profile & MCP" }).first().click();
    await expect(page.getByRole("heading", { name: /MCP Bearer Tokens/i })).toBeVisible();
    await page.getByRole("button", { name: "Generate Token" }).click();
    await expect(page.getByText(/Copy now — shown once/i)).toBeVisible();
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await expect(page.getByText("Revoked").first()).toBeVisible();
  });

  test("mobile viewport renders cleanly without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await page.getByRole("button", { name: /Veg · Bengaluru/i }).click();
    await expect(page.getByRole("heading", { name: /Genie Ordering Assistant/i })).toBeVisible();
    await expect(page.getByLabel("Message Genie")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBe(false);
  });
});
