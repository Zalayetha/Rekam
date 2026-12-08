import { expect, test } from "@playwright/test";

test("consult screen shows chat and copilot side by side", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Rekam" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Patient chat" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Copilot" })).toBeVisible();
  await expect(page.getByText("tanggung jawab dokter")).toBeVisible();
});
