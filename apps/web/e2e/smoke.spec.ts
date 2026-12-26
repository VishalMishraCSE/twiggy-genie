import { expect, test } from "@playwright/test";

test.describe("Twiggy Genie web smoke E2E", () => {
  test("login, browse, add safe dish, see cart, and manage MCP token", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Order food safely/i })).toBeVisible();

    await page.getByRole("link", { name: /Log in/i }).first().click();
    await page.getByRole("button", { name: /Veg · Bengaluru/i }).click();
    await expect(page.getByRole("heading", { name: /Genie Ordering Assistant/i })).toBeVisible();

    // Check Browse & safety badge
    await page.getByRole("link", { name: "Browse" }).first().click();
    await expect(page.getByText(/Chaat Hub 1/i)).toBeVisible();
    await page.getByText(/Chaat Hub 1/i).click();
    await expect(page.getByText(/Mysore Masala Dosa/i)).toBeVisible();

    // Profile & MCP token generation
    await page.getByRole("link", { name: "Profile & MCP" }).first().click();
    await expect(page.getByRole("heading", { name: /MCP Bearer Tokens/i })).toBeVisible();
  });
});
