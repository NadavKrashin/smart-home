import { expect, test } from "@playwright/test";
import { signIn } from "./bench";

test("signs in through Home Assistant", async ({ page }) => {
  await page.goto("index.html");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  await signIn(page);

  // The one-time login code must not stay in the address bar.
  expect(new URL(page.url()).search).toBe("");
  await expect(page.getByRole("group", { name: "Floor plan" })).toBeVisible();

  // The other tests reuse this login.
  await page.context().storageState({ path: "e2e/.auth/state.json" });
});
