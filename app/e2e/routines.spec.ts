// Milestone 4: every routine is a switch on the Routines screen, next to the
// wake time and the Guest and Holiday switches. Checked in Home Assistant itself.

import { expect, test } from "@playwright/test";
import { modes, routineGroups, routines, times, WAKE_TIME } from "../src/home";
import { call, hoursFromNow, is, press, ready, rest } from "./bench";

/** A picker's "HH:MM" as Home Assistant stores it. */
const stored = (time: string) => `${time}:00`;

test.beforeEach(async ({ page }) => {
  await rest();
  await page.goto("index.html#routines");
  await ready(page);
});

test.afterAll(rest);

test("lists every routine by place, each switched on", async ({ page }) => {
  for (const { place } of routineGroups) {
    await expect(page.getByRole("region", { name: place })).toBeVisible();
  }
  const rows = page.locator('.routine[data-entity^="automation."]');
  await expect(rows).toHaveCount(routines.length);
  await expect(rows.getByRole("switch", { checked: false })).toHaveCount(0);
});

test("a routine switched off does nothing until it is switched back on", async ({ page }) => {
  const row = page.locator('.routine[data-entity="automation.living_sofa_button"]');
  const toggle = row.getByRole("switch", { name: "Sofa button" });

  await toggle.click();
  await expect.poll(() => is("automation.living_sofa_button")).toBe("off");
  await expect(row).toHaveAttribute("data-on", "false");
  await press("sofa", "single");
  // Nothing to wait for: give the routine the time it would have needed.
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
  // Nothing to wait for: give a wrongly sent command the time to arrive.
  await page.waitForTimeout(500);
  expect(await is("automation.guest_shelter_alert")).toBe("on");

  page.once("dialog", (dialog) => void dialog.accept());
  await toggle.click();
  await expect.poll(() => is("automation.guest_shelter_alert")).toBe("off");

  // Back on: no question.
  await toggle.click();
  await expect.poll(() => is("automation.guest_shelter_alert")).toBe("on");
});

test("the wake time is set from the app and follows a change made elsewhere", async ({ page }) => {
  const [first, second, third] = [hoursFromNow(6), hoursFromNow(8), hoursFromNow(10)];
  const picker = page.getByLabel("Wake time");

  await call("input_datetime.set_datetime", WAKE_TIME, { time: stored(first) });
  await expect(picker).toHaveValue(first);

  await picker.fill(second);
  await expect.poll(() => is(WAKE_TIME)).toBe(stored(second));
  await expect(picker).toHaveValue(second);

  await call("input_datetime.set_datetime", WAKE_TIME, { time: stored(third) });
  await expect(picker).toHaveValue(third);
});

test("every time a routine uses has a picker that sets it", async ({ page }) => {
  const chosen = hoursFromNow(6);
  const pickers = routineGroups.flatMap((group) =>
    (group.times ?? []).map((setting) => ({ place: group.place, ...setting })),
  );
  // Together with the wake time above, that is every time in home.ts.
  expect(pickers.length).toBe(times.length - 1);

  for (const { place, name, id } of pickers) {
    const picker = page.getByRole("region", { name: place }).getByLabel(name);
    await expect(picker, name).toHaveValue(/^\d{2}:\d{2}$/);
    await picker.fill(chosen);
    await expect.poll(() => is(id), name).toBe(stored(chosen));
  }
});

test("the modes are switched here", async ({ page }) => {
  for (const mode of modes) {
    await page.getByRole("switch", { name: mode.name }).click();
    await expect.poll(() => is(mode.id), mode.name).toBe("on");
  }
});
