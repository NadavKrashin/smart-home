// Milestone 3: lights, curtains, the AC, plugs and scenes can be changed from
// the app. Every test checks the result in Home Assistant itself (`state`),
// not only on screen.

import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import { call, rest, state } from "./bench";

const brightness = async (id: string) => (await state(id)).attributes.brightness;
const kelvin = async (id: string) => (await state(id)).attributes.color_temp_kelvin;
const is = async (id: string) => (await state(id)).state;

async function openRoom(page: Page, id: string, name: string) {
  await page.locator(`[data-room="${id}"]`).click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.beforeEach(async ({ page }) => {
  await rest();
  await page.goto("index.html");
  await expect(page.locator(".link")).toHaveText("Live");
});

test.afterAll(rest);

test("a light is switched, dimmed and warmed from its room", async ({ page }) => {
  const sheet = await openRoom(page, "dining", "Dining");
  const row = sheet.locator('[data-entity="light.dining_pendant"]');
  const toggle = sheet.getByRole("switch", { name: "Pendant" });

  // Off: one quiet line, no sliders.
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(row.getByRole("slider")).toHaveCount(0);

  await toggle.click();
  await expect.poll(() => is("light.dining_pendant")).toBe("on");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-room="dining"]')).toHaveAttribute("data-lit", "true");

  await row.getByRole("slider", { name: "Brightness" }).fill("40");
  await expect.poll(() => brightness("light.dining_pendant")).toBe(102);
  await expect(row).toContainText("40%");

  await row.getByRole("slider", { name: "Warmth" }).fill("3000");
  await expect.poll(() => kelvin("light.dining_pendant")).toBe(3000);
  await expect(row).toContainText("3000K");

  await toggle.click();
  await expect.poll(() => is("light.dining_pendant")).toBe("off");
  await expect(row.getByRole("slider")).toHaveCount(0);
});

test("a slider follows a change made elsewhere", async ({ page }) => {
  await call("light.turn_on", "light.dining_pendant", { brightness_pct: 20, color_temp_kelvin: 2700 });
  const sheet = await openRoom(page, "dining", "Dining");
  const slider = sheet.getByRole("slider", { name: "Brightness" });
  await expect(slider).toHaveValue("20");

  await call("light.turn_on", "light.dining_pendant", { brightness_pct: 80 });
  await expect(slider).toHaveValue("80");
});

test("All off switches a room's lights together", async ({ page }) => {
  await call("light.turn_on", ["light.living_arc_lamp", "light.govee_floor_lamp"], { brightness_pct: 50 });
  const sheet = await openRoom(page, "living", "Living");

  await sheet.getByRole("button", { name: "All off" }).click();
  await expect.poll(() => is("light.living_arc_lamp")).toBe("off");
  await expect.poll(() => is("light.govee_floor_lamp")).toBe("off");

  await sheet.getByRole("button", { name: "All on" }).click();
  await expect.poll(() => is("light.living_mushroom_lamp")).toBe("on");
  await expect(sheet.getByRole("button", { name: "All off" })).toBeVisible();
});

test("curtains close, open and stop part way", async ({ page }) => {
  const sheet = await openRoom(page, "living", "Living");
  const left = sheet.locator('[data-entity="cover.living_curtain_left"]');

  await expect(left.getByRole("button", { name: "Open" })).toBeDisabled();
  await left.getByRole("button", { name: "Close" }).click();
  await expect.poll(() => is("cover.living_curtain_left")).toBe("closed");
  await expect(left).toContainText("Closed");
  await expect(left.getByRole("button", { name: "Close" })).toBeDisabled();

  await left.getByRole("slider", { name: "Position" }).fill("50");
  await expect.poll(async () => (await state("cover.living_curtain_left")).attributes.current_position).toBe(50);
  await expect(left).toContainText("Open 50%");

  await sheet.getByRole("button", { name: "Close all" }).click();
  await expect.poll(() => is("cover.living_curtain_left")).toBe("closed");
  await expect.poll(() => is("cover.living_curtain_right")).toBe("closed");

  await sheet.getByRole("button", { name: "Open all" }).click();
  await expect.poll(() => is("cover.living_curtain_right")).toBe("open");
});

test("the AC changes mode and temperature", async ({ page }) => {
  const sheet = await openRoom(page, "living", "Living");
  const warmer = sheet.getByRole("button", { name: "Warmer" });
  const cooler = sheet.getByRole("button", { name: "Cooler" });

  // Off: the temperature cannot be changed.
  await expect(sheet.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
  await expect(warmer).toBeDisabled();

  await sheet.getByRole("radio", { name: "Cool" }).click();
  await expect.poll(() => is("climate.living_ac")).toBe("cool");
  await expect(sheet.getByRole("radio", { name: "Cool" })).toHaveAttribute("aria-checked", "true");

  // Three quick taps are one change of three degrees, not three races.
  await cooler.click();
  await cooler.click();
  await cooler.click();
  await expect(sheet.getByRole("group", { name: "Air conditioner temperature" })).toContainText("21°");
  await expect.poll(async () => (await state("climate.living_ac")).attributes.temperature).toBe(21);
  await expect(page.locator('.status-row[data-entity="climate.living_ac"]')).toContainText("Cool to 21°");

  await warmer.click();
  await expect.poll(async () => (await state("climate.living_ac")).attributes.temperature).toBe(22);

  await sheet.getByRole("radio", { name: "Off" }).click();
  await expect.poll(() => is("climate.living_ac")).toBe("off");
});

test("a plug is switched from its room", async ({ page }) => {
  const sheet = await openRoom(page, "office", "Office");
  const plug = sheet.getByRole("switch", { name: "Desk plug" });

  await plug.click();
  await expect.poll(() => is("switch.office_desk")).toBe("on");
  await expect(plug).toHaveAttribute("aria-checked", "true");

  await plug.click();
  await expect.poll(() => is("switch.office_desk")).toBe("off");
});

test("the arc lamp is out of reach while its plug is off; a scene brings it back", async ({ page }) => {
  const sheet = await openRoom(page, "living", "Living");
  const lamp = sheet.getByRole("switch", { name: "Arc lamp", exact: true });
  const plug = sheet.getByRole("switch", { name: "Arc lamp plug" });
  await expect(lamp).toBeEnabled();

  await plug.click();
  await expect.poll(() => is("switch.living_arc_plug")).toBe("off");
  await expect(sheet.locator('[data-entity="light.living_arc_lamp"]')).toContainText("Unavailable");
  await expect(lamp).toBeDisabled();

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Movie" }).click();
  await expect.poll(() => is("switch.living_arc_plug")).toBe("on");
  await expect.poll(() => brightness("light.living_arc_lamp")).toBe(26);
});

test("the master bedroom curtain is in its room", async ({ page }) => {
  const sheet = await openRoom(page, "master", "Master");
  await sheet.getByRole("button", { name: "Close" }).last().click();
  await expect.poll(() => is("cover.master_curtain")).toBe("closed");
  await sheet.getByRole("button", { name: "Open" }).click();
  await expect.poll(() => is("cover.master_curtain")).toBe("open");
});

test("a scene button on the Home screen runs the scene", async ({ page }) => {
  const row = page.getByRole("group", { name: "Scenes" });
  await expect(row.getByRole("button")).toHaveCount(8);
  await expect(row.getByRole("switch", { name: "Guest mode" })).toBeVisible();

  await row.getByRole("button", { name: "Dinner" }).click();
  await expect(row.getByRole("button", { name: "Dinner" })).toHaveAttribute("data-active", "true");
  await expect.poll(() => brightness("light.dining_pendant")).toBe(102);
  await expect.poll(() => is("light.living_arc_lamp")).toBe("on");
  await expect(page.locator('[data-room="dining"]')).toHaveAttribute("data-lit", "true");
  // The highlight is an acknowledgement, not a mode: it fades.
  await expect(row.getByRole("button", { name: "Dinner" })).toHaveAttribute("data-active", "false");
});

test("the Scenes screen has the nine scenes; Guest mode pauses Away", async ({ page }) => {
  await page.getByRole("link", { name: "Scenes" }).click();
  await expect(page).toHaveURL(/#scenes$/);
  const grid = page.getByRole("group", { name: "Scenes" });
  await expect(grid.locator(".scene")).toHaveCount(9);
  await expect(page.getByRole("group", { name: "Floor plan" })).toHaveCount(0);

  await grid.getByRole("button", { name: "Movie" }).click();
  await expect.poll(() => is("cover.living_curtain_left")).toBe("closed");
  await expect.poll(() => brightness("light.living_arc_lamp")).toBe(26);

  const guest = grid.getByRole("switch", { name: "Guest mode" });
  const away = grid.getByRole("button", { name: "Away" });
  await expect(away).toBeEnabled();
  await guest.click();
  await expect.poll(() => is("input_boolean.guest_mode")).toBe("on");
  await expect(guest).toHaveAttribute("aria-checked", "true");
  await expect(away).toBeDisabled();
  await expect(away).toContainText("Paused while Guest mode is on");

  await guest.click();
  await expect.poll(() => is("input_boolean.guest_mode")).toBe("off");
  await expect(away).toBeEnabled();

  // The screen is part of the address: a reload stays here, Back goes home.
  await page.reload();
  await expect(grid.locator(".scene")).toHaveCount(9);
  await page.goBack();
  await expect(page.getByRole("group", { name: "Floor plan" })).toBeVisible();
});

test("nothing can be changed while the hub is offline", async ({ page }) => {
  // The hub goes away and stays away: open sockets are cut, new ones refused.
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
  const sheet = await openRoom(page, "dining", "Dining");
  await expect(sheet.getByRole("switch", { name: "Pendant" })).toBeEnabled();

  hubUp = false;
  for (const socket of open) await socket.close();
  await expect(page.locator(".link")).toHaveText("Offline");
  await expect(sheet.getByRole("switch", { name: "Pendant" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Dinner" })).toBeDisabled();

  // Back: the controls work again without a reload.
  hubUp = true;
  await expect(page.locator(".link")).toHaveText("Live");
  await page.getByRole("button", { name: "Dinner" }).click();
  await expect.poll(() => is("light.dining_pendant")).toBe("on");
});

test("a failed action says so in one line and changes nothing", async ({ page }) => {
  // The hub answers every action with an error, as if the bulb did not respond.
  await page.routeWebSocket(/\/api\/websocket/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      if (message.type !== "call_service") return server.send(raw);
      socket.send(
        JSON.stringify({
          id: message.id,
          type: "result",
          success: false,
          error: { code: "home_assistant_error", message: "The bulb did not answer" },
        }),
      );
    });
  });
  await page.reload();
  await expect(page.locator(".link")).toHaveText("Live");
  const sheet = await openRoom(page, "dining", "Dining");
  const toggle = sheet.getByRole("switch", { name: "Pendant" });

  await toggle.click();
  await expect(page.locator(".notice")).toHaveText("That did not work: The bulb did not answer");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await is("light.dining_pendant")).toBe("off");
});
