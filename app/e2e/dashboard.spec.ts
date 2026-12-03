import { expect, test, type WebSocketRoute } from "@playwright/test";
import { alertState, call, helper, signIn } from "./bench";

const room = (id: string) => `[data-room="${id}"]`;
const row = (entityId: string) => `.status-row[data-entity="${entityId}"]`;

test.beforeEach(async ({ page }) => {
  await page.goto("index.html");
  await expect(page.locator(".link")).toHaveText("Live");
});

test("stays signed in after a reload", async ({ page }) => {
  await page.reload();
  await expect(page.locator(".link")).toHaveText("Live");
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
});

test("a room glows while its light is on", async ({ page }) => {
  await call("light.turn_off", "light.dining_pendant");
  await expect(page.locator(room("dining"))).toHaveAttribute("data-lit", "false");
  const dark = await page.locator(`${room("dining")} .room-shape`).evaluate((el) => getComputedStyle(el).fill);

  await call("light.turn_on", "light.dining_pendant", { brightness_pct: 60, color_temp_kelvin: 2700 });
  await expect(page.locator(room("dining"))).toHaveAttribute("data-lit", "true");
  await expect(page.locator(".summary")).toContainText(/\d+ lights? on/);
  await expect
    .poll(() => page.locator(`${room("dining")} .room-shape`).evaluate((el) => getComputedStyle(el).fill))
    .not.toBe(dark);

  await call("light.turn_off", "light.dining_pendant");
  await expect(page.locator(room("dining"))).toHaveAttribute("data-lit", "false");
});

test("doors show on the plan and in the status list", async ({ page }) => {
  const mark = page.locator('[data-door="binary_sensor.balcony_door"]');
  await helper("balcony_door", false);
  await expect(mark).toHaveAttribute("data-open", "false");
  await expect(page.locator(row("binary_sensor.balcony_door"))).toContainText("Closed");

  await helper("balcony_door", true);
  await expect(mark).toHaveAttribute("data-open", "true");
  await expect(page.locator(row("binary_sensor.balcony_door"))).toContainText("Open");

  await helper("balcony_door", false);
});

test("the living room shows temperature and AC", async ({ page }) => {
  await call("input_number.set_value", "input_number.bench_living_temperature", { value: 27.5 });
  await call("climate.set_hvac_mode", "climate.living_ac", { hvac_mode: "cool" });
  await call("climate.set_temperature", "climate.living_ac", { temperature: 24 });
  await expect(page.locator(room("living"))).toContainText("27.5°");
  await expect(page.locator(room("living"))).toContainText("cool 24°");
  await expect(page.locator(row("climate.living_ac"))).toContainText("Cool to 24°");

  await call("climate.set_hvac_mode", "climate.living_ac", { hvac_mode: "off" });
  await call("input_number.set_value", "input_number.bench_living_temperature", { value: 24 });
  await expect(page.locator(row("climate.living_ac"))).toContainText("Off");
});

test("tapping a room opens its sheet with live states", async ({ page }) => {
  await call("light.turn_off", "light.living_arc_lamp");
  await page.locator(room("living")).click();
  const sheet = page.getByRole("dialog", { name: "Living" });
  await expect(sheet).toBeVisible();
  const lamp = sheet.locator('[data-entity="light.living_arc_lamp"]');
  await expect(lamp).toContainText("Off");

  await call("light.turn_on", "light.living_arc_lamp", { brightness_pct: 10, color_temp_kelvin: 2700 });
  await expect(lamp).toContainText("On · 10% · 2700K");
  await call("light.turn_off", "light.living_arc_lamp");

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("a Home Front alert shows a banner and marks the shelter", async ({ page }) => {
  await alertState("pre_alert");
  await expect(page.getByRole("alert")).toContainText("Early warning");

  await alertState("alert");
  await expect(page.getByRole("alert")).toContainText("Home Front Command alert");
  await expect(page.locator(room("guest"))).toHaveAttribute("data-alert", "true");

  await alertState("ok");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(room("guest"))).toHaveAttribute("data-alert", "false");
});

// plan.md section 6: when the Mac mini restarts, the app must say so clearly
// and reconnect by itself. The "restart" here is the WebSocket being cut.
test("shows hub offline, then reconnects by itself", async ({ page }) => {
  let hubUp = true;
  const open = new Set<WebSocketRoute>();
  await page.routeWebSocket(/\/api\/websocket/, (socket) => {
    if (!hubUp) {
      void socket.close();
      return;
    }
    socket.connectToServer();
    open.add(socket);
  });
  await page.reload();
  await expect(page.locator(".link")).toHaveText("Live");

  hubUp = false;
  for (const socket of open) await socket.close();
  await expect(page.locator(".link")).toHaveText("Offline");
  await expect(page.getByRole("status")).toContainText("Hub offline");
  // The last known state stays on screen.
  await expect(page.getByRole("group", { name: "Floor plan" })).toBeVisible();

  hubUp = true;
  await expect(page.locator(".link")).toHaveText("Live");
  await expect(page.getByRole("status")).toHaveCount(0);

  // And it is live again, not just labelled so.
  await helper("front_door", true);
  await expect(page.locator(row("binary_sensor.front_door"))).toContainText("Open");
  await helper("front_door", false);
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
