// Helpers for browser tests: drive the bench's fake devices over Home
// Assistant's REST API, log in through its login page, and wait for the app.
//
// What exists in the apartment comes from ../src/home, the same file the app
// uses, so a new device, scene or routine needs no change here.

import { expect, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import { allDevices, GUEST_MODE, HOLIDAY_MODE, rooms, scenes } from "../src/home";

const HASS = "http://127.0.0.1:8123";
const CLIENT_ID = `${HASS}/`;
export const USERNAME = "bench";
export const PASSWORD = "bench";

/** No request to the bench may hang a test: after this many milliseconds it fails. */
const REQUEST_TIMEOUT = 10_000;

const request = (path: string, init: RequestInit = {}) =>
  fetch(`${HASS}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT) });

let cachedToken: string | undefined;

async function token(): Promise<string> {
  if (cachedToken) return cachedToken;
  const json = { "Content-Type": "application/json" };
  const flow = await (
    await request("/auth/login_flow", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ client_id: CLIENT_ID, handler: ["homeassistant", null], redirect_uri: CLIENT_ID }),
    })
  ).json();
  const login = await (
    await request(`/auth/login_flow/${flow.flow_id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ client_id: CLIENT_ID, username: USERNAME, password: PASSWORD }),
    })
  ).json();
  const tokens = await (
    await request("/auth/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code: login.result, client_id: CLIENT_ID }),
    })
  ).json();
  if (typeof tokens.access_token !== "string") {
    throw new Error(`Bench login failed: ${JSON.stringify(tokens)}. Is \`make bench\` running?`);
  }
  cachedToken = tokens.access_token;
  return tokens.access_token;
}

/** A request to Home Assistant's API as the bench user; throws unless it answers 2xx. */
async function api(what: string, path: string, body?: unknown): Promise<Response> {
  const response = await request(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${what}: ${response.status} ${await response.text()}`);
  return response;
}

// --- Home Assistant, past the app -------------------------------------------

/** Call a Home Assistant action, e.g. call("light.turn_on", "light.dining_pendant", { brightness_pct: 40 }). */
export async function call(service: string, entityId: string | string[], data: Record<string, unknown> = {}) {
  await api(`${service} on ${entityId}`, `services/${service.replace(".", "/")}`, { entity_id: entityId, ...data });
}

export interface BenchState {
  state: string;
  attributes: Record<string, unknown>;
}

/** What Home Assistant itself says an entity is doing, read past the app. */
export async function state(entityId: string): Promise<BenchState> {
  return (await (await api(entityId, `states/${entityId}`)).json()) as BenchState;
}

/** An entity's state in Home Assistant: `await expect.poll(() => is("light.x")).toBe("on")`. */
export const is = async (entityId: string) => (await state(entityId)).state;

// --- The bench's fake devices -----------------------------------------------

/** Press a fake button: press("sofa", "double"). */
export async function press(button: "sofa" | "nightstand" | "entrance", kind: "single" | "double" | "hold") {
  await api(`Pressing ${button}`, "events/bench_button_press", { button, press: kind });
}

/** Flip one of the bench's "Bench: ..." switches, e.g. helper("balcony_door", true) opens that door. */
export const helper = (name: string, on: boolean) =>
  call(`input_boolean.turn_${on ? "on" : "off"}`, `input_boolean.bench_${name}`);

export const alertState = (option: "ok" | "pre_alert" | "alert") =>
  call("input_select.select_option", "input_select.bench_oref_alert", { option });

/** What the fake thermometer in the living room reads. */
export const temperature = (value: number) =>
  call("input_number.set_value", "input_number.bench_living_temperature", { value });

/** What the washer's plug measures, in watts. */
export const washerPower = (value: number) =>
  call("input_number.set_value", "input_number.bench_laundry_washer_power", { value });

const ofKind = (kind: string) => allDevices.filter((device) => device.kind === kind).map((device) => device.id);

// The bench's switches as they are after `make bench-reset`
// (bench/packages/bench_devices.yaml). A new `bench_*` helper belongs here too.
const BENCH_OFF = ["front_door", "balcony_door", "corridor_motion", "entrance_motion", "office_motion"];
const BENCH_SELECTED = { weather: "sunny", vacuum_state: "docked" };

/**
 * The whole bench back to rest, so that no test depends on the one before it:
 * the fake sensors quiet, lights and plugs off, curtains open, the AC off, no
 * scene running, the modes off, every routine on and the times at their
 * defaults.
 */
export async function rest() {
  // The fake world first: a door closing or the alert ending can start a
  // routine, and what it changes is put back right after.
  await alertState("ok");
  for (const name of BENCH_OFF) await helper(name, false);
  await helper("arc_lamp_unreachable", false);
  await helper("nadav_home", true);
  for (const [name, option] of Object.entries(BENCH_SELECTED)) {
    await call("input_select.select_option", `input_select.bench_${name}`, { option });
  }
  await temperature(24);
  await washerPower(0);

  await call(
    "script.turn_off",
    scenes.filter((scene) => !scene.toggle).map((scene) => scene.id),
  );
  await call("light.turn_off", ofKind("light"));
  await call("switch.turn_off", ofKind("plug"));
  await call("cover.open_cover", ofKind("cover"));
  for (const ac of ofKind("climate")) {
    await call("climate.set_temperature", ac, { temperature: 24 });
    await call("climate.set_hvac_mode", ac, { hvac_mode: "off" });
  }
  await call("input_boolean.turn_off", [GUEST_MODE, HOLIDAY_MODE]);
  await call("automation.turn_on", "all");
  // The default times, from their one source (`trigger` skips its once-only condition).
  await call("automation.trigger", "automation.home_default_times");
}

/**
 * A clock time some hours from now, as the time picker writes it ("HH:MM").
 * Tests set times with this so that a time they choose never arrives while
 * they run and starts a routine, whatever the time of day. Use 4 hours or
 * more: the bench's clock may be in another time zone than the test's.
 */
export function hoursFromNow(hours: number): string {
  const at = new Date(Date.now() + hours * 3_600_000);
  return [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

// --- The app ----------------------------------------------------------------

/** Selectors the tests share. */
export const roomOnPlan = (id: string) => `[data-room="${id}"]`;
export const statusRow = (entityId: string) => `.status-row[data-entity="${entityId}"]`;

/** The app is connected and has the states: what it shows is live. */
export async function ready(page: Page) {
  await expect(page.locator('.app[data-status="online"][data-loaded="true"]')).toBeVisible();
}

/**
 * Notes every connection state the app shows from now on, for states too
 * short to catch by looking: `await expect(seen).toHaveAttribute(STATES_SEEN,
 * "offline online")`.
 */
export const STATES_SEEN = "data-states-seen";
export async function watchConnection(page: Page): Promise<Locator> {
  await page.evaluate((attribute) => {
    const app = document.querySelector(".app");
    if (!(app instanceof HTMLElement)) throw new Error("The app is not on the page");
    const seen: string[] = [];
    new MutationObserver(() => {
      seen.push(app.dataset.status ?? "");
      document.body.setAttribute(attribute, seen.join(" "));
    }).observe(app, { attributeFilter: ["data-status"] });
  }, STATES_SEEN);
  return page.locator("body");
}

/** From the app's sign-in screen, through Home Assistant's login page, back to the dashboard. */
export async function signIn(page: Page) {
  await page.goto("index.html");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/auth\/authorize/);
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/local\/home\//);
  await ready(page);
}

/** Tap a room on the plan; resolves to its sheet. */
export async function openRoom(page: Page, id: string): Promise<Locator> {
  const room = rooms.find((candidate) => candidate.id === id);
  if (!room) throw new Error(`home.ts has no room "${id}"`);
  await page.locator(roomOnPlan(id)).click();
  const sheet = page.getByRole("dialog", { name: room.name });
  // Focus moves into the sheet when it opens, so a keyboard is inside it.
  await expect(sheet).toBeFocused();
  return sheet;
}

/**
 * Lets a test take the hub away from the page and give it back, as when the
 * Mac mini restarts: `down()` cuts the app's connection and refuses new ones,
 * `up()` accepts them again. `silence()` is the hub losing power: the
 * connection stays open and nothing answers on it any more. Reloads the page,
 * so call it before anything else.
 */
export async function hubSwitch(page: Page) {
  let reachable = true;
  const open = new Set<WebSocketRoute>();
  const silent = new Set<WebSocketRoute>();
  await page.routeWebSocket(/\/api\/websocket/, (socket) => {
    if (!reachable) {
      void socket.close();
      return;
    }
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!silent.has(socket)) server.send(message);
    });
    server.onMessage((message) => {
      if (!silent.has(socket)) socket.send(message);
    });
    open.add(socket);
  });
  await page.reload();
  await ready(page);
  return {
    async down() {
      reachable = false;
      for (const socket of open) await socket.close();
      open.clear();
      await expect(page.locator(".link")).toHaveText("Offline");
    },
    async up() {
      reachable = true;
      // The app reconnects by itself; nothing reloads the page.
      await ready(page);
    },
    /** The connections open now go quiet; a new one works. */
    silence() {
      for (const socket of open) silent.add(socket);
    },
  };
}
