// Helpers for browser tests: drive the bench's fake devices over Home
// Assistant's REST API, and log in through its login page.

import { expect, type Page } from "@playwright/test";

const HASS = "http://127.0.0.1:8123";
const CLIENT_ID = `${HASS}/`;
export const USERNAME = "bench";
export const PASSWORD = "bench";

let cachedToken: string | undefined;

async function token(): Promise<string> {
  if (cachedToken) return cachedToken;
  const json = { "Content-Type": "application/json" };
  const flow = await (
    await fetch(`${HASS}/auth/login_flow`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ client_id: CLIENT_ID, handler: ["homeassistant", null], redirect_uri: CLIENT_ID }),
    })
  ).json();
  const login = await (
    await fetch(`${HASS}/auth/login_flow/${flow.flow_id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ client_id: CLIENT_ID, username: USERNAME, password: PASSWORD }),
    })
  ).json();
  const tokens = await (
    await fetch(`${HASS}/auth/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code: login.result, client_id: CLIENT_ID }),
    })
  ).json();
  if (!tokens.access_token) throw new Error(`Bench login failed: ${JSON.stringify(tokens)}. Is \`make bench\` running?`);
  cachedToken = tokens.access_token as string;
  return cachedToken;
}

/** Call a Home Assistant action, e.g. call("light.turn_on", "light.dining_pendant", { brightness_pct: 40 }). */
export async function call(service: string, entityId: string | string[], data: Record<string, unknown> = {}) {
  const [domain, name] = service.split(".");
  const response = await fetch(`${HASS}/api/services/${domain}/${name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ entity_id: entityId, ...data }),
  });
  if (!response.ok) throw new Error(`${service} on ${entityId}: ${response.status} ${await response.text()}`);
}

export interface BenchState {
  state: string;
  attributes: Record<string, unknown>;
}

/** What Home Assistant itself says an entity is doing, read past the app. */
export async function state(entityId: string): Promise<BenchState> {
  const response = await fetch(`${HASS}/api/states/${entityId}`, {
    headers: { Authorization: `Bearer ${await token()}` },
  });
  if (!response.ok) throw new Error(`${entityId}: ${response.status} ${await response.text()}`);
  return (await response.json()) as BenchState;
}

/** Press a fake button: press("sofa", "double"). */
export async function press(button: "sofa" | "nightstand" | "entrance", kind: "single" | "double" | "hold") {
  const response = await fetch(`${HASS}/api/events/bench_button_press`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ button, press: kind }),
  });
  if (!response.ok) throw new Error(`Pressing ${button}: ${response.status} ${await response.text()}`);
}

/** Flip one of the bench's "Bench: ..." helpers. */
export const helper = (name: string, on: boolean) =>
  call(`input_boolean.turn_${on ? "on" : "off"}`, `input_boolean.bench_${name}`);

export const alertState = (option: "ok" | "pre_alert" | "alert") =>
  call("input_select.select_option", "input_select.bench_oref_alert", { option });

/** From the app's sign-in screen, through Home Assistant's login page, back to the dashboard. */
export async function signIn(page: Page) {
  await page.goto("index.html");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/auth\/authorize/);
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/local\/home\//);
  await expect(page.locator(".link")).toHaveText("Live");
}

const LIGHTS = [
  "light.living_arc_lamp",
  "light.living_mushroom_lamp",
  "light.living_tv_backlight",
  "light.govee_floor_lamp",
  "light.dining_pendant",
  "light.corridor_ceiling",
  "light.entrance_ceiling",
  "light.master_bedside_left",
  "light.master_bedside_right",
  "light.office_ceiling",
  "light.guest_ceiling",
];

/** Everything the app can change, back to rest: lights off, curtains open, AC off. */
export async function rest() {
  await call("light.turn_off", LIGHTS);
  await call("cover.open_cover", ["cover.living_curtain_left", "cover.living_curtain_right", "cover.master_curtain"]);
  await call("climate.set_temperature", "climate.living_ac", { temperature: 24 });
  await call("climate.set_hvac_mode", "climate.living_ac", { hvac_mode: "off" });
  await call("switch.turn_off", "switch.office_desk");
  // The arc lamp's bulb is only reachable while its plug is on.
  await call("switch.turn_on", "switch.living_arc_plug");
  await call("input_boolean.turn_off", ["input_boolean.guest_mode", "input_boolean.holiday_mode"]);
  await call("automation.turn_on", "all");
  // The default times, from their one source (trigger skips its once-only condition).
  await call("automation.trigger", "automation.home_default_times");
}
