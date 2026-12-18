import { expect, test } from "@playwright/test";

test("opens the Mapping Canvas workspace", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Mapping Canvas home" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Layers" })).toBeVisible();
  await expect(page.getByText("Your map starts here")).toBeVisible();
});