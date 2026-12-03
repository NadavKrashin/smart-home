// Milestone 2: the Home screen shows what the home is doing, live. The fake
// devices are changed past the app (`call`, `helper`), and the app must follow.

import { expect, test } from "@playwright/test";
import { SHELTER_ROOM } from "../src/home";
import {
  alertState,
  call,
  helper,
  hubSwitch,
  openRoom,
  ready,
  rest,
  roomOnPlan,
  STATES_SEEN,
  signIn,
  statusRow,
  temperature,
  washerPower,
  watchConnection,
} from "./bench";

test.beforeEach(async ({ page }) => {
  await rest();
  await page.goto("index.html");
  await ready(page);
});

test.afterAll(rest);

test("stays signed in after a reload", async ({ page }) => {
  await page.reload();
  await ready(page);
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
});

test("a room glows while its light is on", async ({ page }) => {
  const dining = page.locator(roomOnPlan("dining"));
  const fill = () => dining.locator(".room-shape").evaluate((shape) => getComputedStyle(shape).fill);
  await expect(dining).toHaveAttribute("data-lit", "false");
  await expect(page.locator(".summary")).toContainText("All lights off");
  const dark = await fill();

  await call("light.turn_on", "light.dining_pendant", { brightness_pct: 60, color_temp_kelvin: 2700 });
  await expect(dining).toHaveAttribute("data-lit", "true");
  await expect(page.locator(".summary")).toContainText("1 light on");
  await expect.poll(fill).not.toBe(dark);

  await call("light.turn_off", "light.dining_pendant");
  await expect(dining).toHaveAttribute("data-lit", "false");
});

test("doors show on the plan and in the status list", async ({ page }) => {
  const mark = page.locator('[data-door="binary_sensor.balcony_door"]');
  const row = page.locator(statusRow("binary_sensor.balcony_door"));
  await expect(mark).toHaveAttribute("data-open", "false");
  await expect(row).toContainText("Closed");

  await helper("balcony_door", true);
  await expect(mark).toHaveAttribute("data-open", "true");
  await expect(row).toContainText("Open");
});

test("the living room shows temperature and AC", async ({ page }) => {
  const living = page.locator(roomOnPlan("living"));
  const row = page.locator(statusRow("climate.living_ac"));
  // Warm, but below what the "Too warm" routine reacts to.
  await temperature(26.5);
  await call("climate.set_hvac_mode", "climate.living_ac", { hvac_mode: "cool" });
  await call("climate.set_temperature", "climate.living_ac", { temperature: 23 });
  await expect(living).toContainText("26.5°");
  await expect(living).toContainText("Cool 23°");
  await expect(row).toContainText("Cool to 23°");

  await call("climate.set_hvac_mode", "climate.living_ac", { hvac_mode: "off" });
  await expect(row).toContainText("Off");
  await expect(living).not.toContainText("Cool");
});

test("the washer shows its power while it runs", async ({ page }) => {
  const row = page.locator(statusRow("switch.laundry_washer"));
  await expect(row).toContainText("Off");

  await call("switch.turn_on", "switch.laundry_washer");
  await washerPower(450);
  await expect(row).toContainText("On · 450 W");
});

test("tapping a room opens its sheet with live states", async ({ page }) => {
  const sheet = await openRoom(page, "living");
  const lamp = sheet.locator('[data-entity="light.living_arc_lamp"]');
  await expect(lamp).toContainText("Off");

  await call("light.turn_on", "light.living_arc_lamp", { brightness_pct: 10, color_temp_kelvin: 2700 });
  await expect(lamp).toContainText("On · 10% · 2700K");

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("a Home Front alert shows a banner and marks the shelter", async ({ page }) => {
  const shelter = page.locator(roomOnPlan(SHELTER_ROOM));
  await alertState("pre_alert");
  await expect(page.getByRole("alert")).toContainText("Early warning");

  await alertState("alert");
  await expect(page.getByRole("alert")).toContainText("Home Front Command alert");
  await expect(shelter).toHaveAttribute("data-alert", "true");

  await alertState("ok");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(shelter).toHaveAttribute("data-alert", "false");
});

// plan.md section 6: when the Mac mini restarts, the app must say so clearly
// and reconnect by itself.
test("shows hub offline, then reconnects by itself", async ({ page }) => {
  const hub = await hubSwitch(page);
  const banner = page.locator('.banner[data-kind="offline"]');

  await hub.down();
  await expect(banner).toContainText("Hub offline");
  // The last known state stays on screen.
  await expect(page.getByRole("group", { name: "Floor plan" })).toBeVisible();

  await hub.up();
  await expect(page.locator(".link")).toHaveText("Live");
  await expect(banner).toHaveCount(0);

  // And it is live again, not just labelled so.
  await helper("balcony_door", true);
  await expect(page.locator(statusRow("binary_sensor.balcony_door"))).toContainText("Open");
});

// A hub that loses power, or a tablet waking from sleep, leaves a connection
// that looks open and is dead. The app checks every 30 seconds and whenever the
// page is looked at again; the test uses the second.
test("notices a hub that went silent, then reconnects by itself", async ({ page }) => {
  const hub = await hubSwitch(page);
  const row = page.locator(statusRow("binary_sensor.balcony_door"));
  const seen = await watchConnection(page);

  hub.silence();
  await helper("balcony_door", true);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  // It said Offline (for as long as the new connection took), and is live again.
  await expect(seen).toHaveAttribute(STATES_SEEN, "offline online");
  // The new connection brought what the dead one missed.
  await expect(row).toContainText("Open");
});

test("sign out forgets the login", async ({ browser }) => {
  // Its own login, so signing out does not end the session the other tests share.
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  await signIn(page);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await context.close();
});
