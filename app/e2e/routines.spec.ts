// Milestone 4: every routine is a switch on the Routines screen, next to the
// wake time and the Guest and Holiday switches. Checked in Home Assistant itself.

import { expect, test } from "@playwright/test";
import { call, press, rest, state } from "./bench";

const is = async (id: string) => (await state(id)).state;

test.beforeEach(async ({ page }) => {
  await rest();
  await page.goto("index.html#routines");
  await expect(page.locator(".link")).toHaveText("Live");
});

test.afterAll(rest);

test("lists every routine by place, each switched on", async ({ page }) => {
  for (const place of ["Living room", "Bedroom", "Corridor and entrance", "Office", "Mamad", "Balcony", "Chores"]) {
    await expect(page.getByRole("region", { name: place })).toBeVisible();
  }
  const routines = page.locator('.routine[data-entity^="automation."]');
  await expect(routines).toHaveCount(18);
  await expect(routines.getByRole("switch", { checked: false })).toHaveCount(0);
});

test("a routine switched off does nothing until it is switched back on", async ({ page }) => {
  const row = page.locator('.routine[data-entity="automation.living_sofa_button"]');
  const toggle = row.getByRole("switch", { name: "Sofa button" });

  await toggle.click();
  await expect.poll(() => is("automation.living_sofa_button")).toBe("off");
  await expect(row).toHaveAttribute("data-on", "false");
  await press("sofa", "single");
  await page.waitForTimeout(1000);
  expect(await is("light.living_arc_lamp")).toBe("off");

  await toggle.click();
  await expect.poll(() => is("automation.living_sofa_button")).toBe("on");
  await press("sofa", "single");
  await expect.poll(() => is("light.living_arc_lamp")).toBe("on");
  await expect(row).toContainText("Ran just now");
});

test("a safety routine asks before it is switched off", async ({ page }) => {
  const toggle = page.getByRole("switch", { name: "Home Front alert" });

  page.once("dialog", (dialog) => void dialog.dismiss());
  await toggle.click();
  await page.waitForTimeout(500);
  expect(await is("automation.guest_shelter_alert")).toBe("on");

  page.once("dialog", (dialog) => void dialog.accept());
  await toggle.click();
  await expect.poll(() => is("automation.guest_shelter_alert")).toBe("off");

  // Back on: no question.
  await toggle.click();
  await expect.poll(() => is("automation.guest_shelter_alert")).toBe("on");
});

test("the wake time is set from the app", async ({ page }) => {
  await call("input_datetime.set_datetime", "input_datetime.wake_time", { time: "07:00:00" });
  const picker = page.getByLabel("Wake time");
  await expect(picker).toHaveValue("07:00");

  await picker.fill("06:45");
  await expect.poll(() => is("input_datetime.wake_time")).toBe("06:45:00");
  await expect(picker).toHaveValue("06:45");

  // And it follows a change made elsewhere.
  await call("input_datetime.set_datetime", "input_datetime.wake_time", { time: "07:15:00" });
  await expect(picker).toHaveValue("07:15");
});

test("the times the routines use are set here", async ({ page }) => {
  const office = page.getByRole("region", { name: "Office" });
  await office.getByLabel("Work starts").fill("08:30");
  await expect.poll(() => is("input_datetime.office_work_start")).toBe("08:30:00");
  await call("input_datetime.set_datetime", "input_datetime.office_work_start", { time: "09:00:00" });
  await expect(office.getByLabel("Work starts")).toHaveValue("09:00");

  for (const [place, label, id] of [
    ["Office", "Work ends", "input_datetime.office_work_end"],
    ["Corridor and entrance", "Night starts", "input_datetime.home_night_start"],
    ["Balcony", "Reminder time", "input_datetime.balcony_watering_time"],
    ["Whole home", "Holiday lights off", "input_datetime.home_holiday_lights_off"],
  ]) {
    const picker = page.getByRole("region", { name: place }).getByLabel(label);
    await expect(picker, label).toHaveValue(/^\d{2}:\d{2}$/);
    const before = await is(id);
    await picker.fill("20:15");
    await expect.poll(() => is(id), label).toBe("20:15:00");
    await call("input_datetime.set_datetime", id, { time: before });
  }
});

test("Guest and Holiday mode are switched here", async ({ page }) => {
  await page.getByRole("switch", { name: "Guest mode" }).click();
  await expect.poll(() => is("input_boolean.guest_mode")).toBe("on");
  await page.getByRole("switch", { name: "Holiday mode" }).click();
  await expect.poll(() => is("input_boolean.holiday_mode")).toBe("on");
});

test("the washer shows its power while it runs", async ({ page }) => {
  await page.getByRole("link", { name: "Home" }).click();
  await call("switch.turn_on", "switch.laundry_washer");
  await call("input_number.set_value", "input_number.bench_laundry_washer_power", { value: 450 });
  await expect(page.locator('.status-row[data-entity="switch.laundry_washer"]')).toContainText("On · 450 W");

  await call("input_number.set_value", "input_number.bench_laundry_washer_power", { value: 0 });
  await call("switch.turn_off", "switch.laundry_washer");
  await expect(page.locator('.status-row[data-entity="switch.laundry_washer"]')).toContainText("Off");
});
