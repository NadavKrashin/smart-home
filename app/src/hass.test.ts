// The connection's state machine (hass.ts), with the Home Assistant library
// replaced by fakes and a fake clock. Every test loads a fresh copy of hass.ts,
// because the module keeps the connection in module-level variables.

import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("home-assistant-js-websocket", async (importOriginal) => ({
  // Keep the real error codes and `isConnectionLost`.
  ...(await importOriginal<typeof import("home-assistant-js-websocket")>()),
  getAuth: vi.fn(),
  createConnection: vi.fn(),
  callService: vi.fn(),
  subscribeEntities: vi.fn(),
}));

const TOKENS_KEY = "home.tokens";
const never = () => new Promise<never>(() => {});

type Listener = (...args: unknown[]) => void;

/** Stands in for the library's Connection: records calls and lets a test fire its events. */
function fakeConnection() {
  const listeners = new Map<string, Listener[]>();
  const connection = {
    ping: vi.fn(() => Promise.resolve()),
    reconnect: vi.fn(),
    close: vi.fn(),
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    fire: (type: string, ...args: unknown[]) => {
      for (const listener of listeners.get(type) ?? []) listener(connection, ...args);
    },
  };
  return connection;
}

/** The browser things hass.ts touches. */
function fakeBrowser({ tokens = true, search = "" } = {}) {
  const stored = new Map<string, string>(tokens ? [[TOKENS_KEY, JSON.stringify({ access_token: "x" })]] : []);
  const pageListeners = new Map<string, () => void>();
  const listen = (type: string, listener: () => void) => pageListeners.set(type, listener);
  const page = { visibilityState: "visible", addEventListener: listen };
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal("location", {
    href: `http://hub.test/local/home/index.html${search}`,
    search,
    origin: "http://hub.test",
  });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { addEventListener: listen });
  return {
    stored,
    page,
    /** Fire a `document` or `window` event. */
    fire: (type: string) => pageListeners.get(type)?.(),
  };
}

/** A fresh hass.ts and the fakes it was given. */
async function load(browser: Parameters<typeof fakeBrowser>[0] = {}) {
  const page = fakeBrowser(browser);
  const hass = await import("./hass");
  const library = await import("home-assistant-js-websocket");
  const connection = fakeConnection();
  const auth = { revoke: vi.fn(() => Promise.resolve()) };
  const fakes = {
    getAuth: library.getAuth as Mock,
    createConnection: library.createConnection as Mock,
    callService: library.callService as Mock,
    subscribeEntities: library.subscribeEntities as Mock,
  };
  fakes.getAuth.mockResolvedValue(auth);
  fakes.createConnection.mockResolvedValue(connection);
  fakes.callService.mockResolvedValue(undefined);
  /** Home Assistant sends states. */
  const pushStates = (states: HassEntities) => fakes.subscribeEntities.mock.calls.at(-1)?.[1](states);
  return { hass, library, page, connection, auth, pushStates, ...fakes };
}

const entity = (entity_id: string, state: string) => ({ entity_id, state, attributes: {} }) as HassEntity;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("starting", () => {
  it("asks to sign in when there is no login", async () => {
    const { hass, getAuth } = await load({ tokens: false });
    await hass.start();
    expect(hass.status.value).toBe("signed-out");
    expect(getAuth).not.toHaveBeenCalled();
  });

  it("connects with a stored login and is loaded once states arrive", async () => {
    const { hass, pushStates } = await load();
    await hass.start();
    expect(hass.status.value).toBe("online");
    expect(hass.loaded.value).toBe(false);
    pushStates({ "light.x": entity("light.x", "on") });
    expect(hass.loaded.value).toBe(true);
    expect(hass.entities.value["light.x"]?.state).toBe("on");
  });

  it("finishes the login when Home Assistant sends the browser back", async () => {
    const { hass, getAuth } = await load({ tokens: false, search: "?auth_callback=1&code=abc&state=xyz" });
    await hass.start();
    expect(getAuth).toHaveBeenCalledOnce();
    expect(hass.status.value).toBe("online");
    // The one-time code is taken out of the address bar.
    expect(String((history.replaceState as Mock).mock.calls.at(-1)?.[2])).toBe("http://hub.test/local/home/index.html");
  });

  it("signs out when the hub no longer accepts the login", async () => {
    const { hass, library, page, getAuth } = await load();
    getAuth.mockRejectedValue(library.ERR_INVALID_AUTH);
    await hass.start();
    expect(hass.status.value).toBe("signed-out");
    expect(page.stored.has(TOKENS_KEY)).toBe(false);
  });

  it("keeps trying while the hub cannot be reached", async () => {
    const { hass, library, connection, createConnection } = await load();
    createConnection.mockRejectedValueOnce(library.ERR_CANNOT_CONNECT);
    await hass.start();
    expect(hass.status.value).toBe("offline");
    createConnection.mockResolvedValue(connection);
    await vi.advanceTimersByTimeAsync(hass.TIMING.retry);
    expect(hass.status.value).toBe("online");
  });
});

describe("signing out", () => {
  it("forgets the login, the states and the connection", async () => {
    const { hass, page, connection, auth, pushStates } = await load();
    await hass.start();
    pushStates({ "light.x": entity("light.x", "on") });
    await hass.signOut();
    expect(auth.revoke).toHaveBeenCalledOnce();
    expect(connection.close).toHaveBeenCalledOnce();
    expect(page.stored.has(TOKENS_KEY)).toBe(false);
    expect([hass.status.value, hass.loaded.value, hass.entities.value]).toEqual(["signed-out", false, {}]);
  });

  it("does not wait for a hub that is not answering", async () => {
    const { hass, auth } = await load();
    await hass.start();
    auth.revoke.mockImplementation(never);
    const done = hass.signOut();
    await vi.advanceTimersByTimeAsync(hass.TIMING.ping);
    await done;
    expect(hass.status.value).toBe("signed-out");
  });

  it("stops retrying", async () => {
    const { hass, library, getAuth, createConnection } = await load();
    createConnection.mockRejectedValue(library.ERR_CANNOT_CONNECT);
    await hass.start();
    await hass.signOut();
    getAuth.mockClear();
    await vi.advanceTimersByTimeAsync(hass.TIMING.retry * 3);
    expect(getAuth).not.toHaveBeenCalled();
    expect(hass.status.value).toBe("signed-out");
  });

  it("drops a connection that was still being made", async () => {
    const { hass, connection, createConnection } = await load();
    let finish: (value: unknown) => void = () => {};
    createConnection.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const started = hass.start();
    await vi.advanceTimersByTimeAsync(0);
    await hass.signOut();
    finish(connection);
    await started;
    expect(connection.close).toHaveBeenCalledOnce();
    expect(hass.status.value).toBe("signed-out");
  });
});

describe("staying connected", () => {
  it("follows the library's own disconnects and reconnects", async () => {
    const { hass, library, connection } = await load();
    await hass.start();
    connection.fire("disconnected");
    expect(hass.status.value).toBe("offline");
    connection.fire("ready");
    expect(hass.status.value).toBe("online");
    connection.fire("reconnect-error", library.ERR_INVALID_AUTH);
    expect(hass.status.value).toBe("signed-out");
  });

  it("leaves a healthy connection alone", async () => {
    const { hass, connection } = await load();
    await hass.start();
    await vi.advanceTimersByTimeAsync(hass.TIMING.heartbeat * 3);
    expect(connection.ping).toHaveBeenCalledTimes(3);
    expect(connection.reconnect).not.toHaveBeenCalled();
    expect(hass.status.value).toBe("online");
  });

  it("notices a hub that went silent, says Offline and reconnects", async () => {
    const { hass, connection } = await load();
    await hass.start();
    connection.ping.mockImplementation(never);
    await vi.advanceTimersByTimeAsync(hass.TIMING.heartbeat + hass.TIMING.ping - 1);
    expect(hass.status.value).toBe("online");
    await vi.advanceTimersByTimeAsync(1);
    expect(hass.status.value).toBe("offline");
    expect(connection.reconnect).toHaveBeenCalledExactlyOnceWith(true);
    connection.fire("ready");
    expect(hass.status.value).toBe("online");
  });

  it("checks at once when the page becomes visible again", async () => {
    const { hass, page, connection } = await load();
    await hass.start();
    page.page.visibilityState = "hidden";
    page.fire("visibilitychange");
    expect(connection.ping).not.toHaveBeenCalled();
    page.page.visibilityState = "visible";
    page.fire("visibilitychange");
    expect(connection.ping).toHaveBeenCalledOnce();
  });
});

describe("call", () => {
  it("sends the action and resolves to true", async () => {
    const { hass, connection, callService } = await load();
    await hass.start();
    expect(await hass.call("light.turn_on", "light.dining_pendant", { brightness_pct: 40 })).toBe(true);
    expect(callService).toHaveBeenCalledExactlyOnceWith(
      connection,
      "light",
      "turn_on",
      { brightness_pct: 40 },
      { entity_id: "light.dining_pendant" },
    );
    expect(hass.notice.value).toBeNull();
  });

  it("changes nothing while offline, and says so", async () => {
    const { hass, connection, callService } = await load();
    await hass.start();
    connection.fire("disconnected");
    expect(await hass.call("light.turn_on", "light.x")).toBe(false);
    expect(callService).not.toHaveBeenCalled();
    expect(hass.notice.value).toBe("Hub offline. Nothing was changed.");
  });

  it("passes on why Home Assistant refused", async () => {
    const { hass, callService } = await load();
    await hass.start();
    callService.mockRejectedValue({ code: "service_validation_error", message: "Bulb is not reachable" });
    expect(await hass.call("light.turn_on", "light.x")).toBe(false);
    expect(hass.notice.value).toBe("That did not work: Bulb is not reachable");
    callService.mockRejectedValue(undefined);
    await hass.call("light.turn_on", "light.x");
    expect(hass.notice.value).toBe("That did not work.");
  });

  it("gives up on a hub that does not answer, and then checks the connection", async () => {
    const { hass, connection, callService } = await load();
    await hass.start();
    callService.mockImplementation(never);
    const result = hass.call("light.turn_on", "light.x");
    await vi.advanceTimersByTimeAsync(hass.TIMING.call);
    expect(await result).toBe(false);
    expect(hass.notice.value).toBe("The hub did not answer. The change could not be confirmed.");
    expect(connection.ping).toHaveBeenCalledOnce();
  });

  it("says when the connection dropped before the answer", async () => {
    const { hass, library, callService } = await load();
    await hass.start();
    callService.mockRejectedValue({
      type: "result",
      success: false,
      error: { code: library.ERR_CONNECTION_LOST, message: "Connection lost" },
    });
    expect(await hass.call("light.turn_on", "light.x")).toBe(false);
    expect(hass.notice.value).toBe("The connection dropped. The change could not be confirmed.");
  });

  it("takes a notice away after a few seconds", async () => {
    const { hass } = await load();
    hass.say("Something");
    await vi.advanceTimersByTimeAsync(hass.TIMING.notice - 1);
    expect(hass.notice.value).toBe("Something");
    await vi.advanceTimersByTimeAsync(1);
    expect(hass.notice.value).toBeNull();
  });

  it("says something when the app itself trips", async () => {
    const { hass, page } = await load();
    await hass.start();
    page.fire("unhandledrejection");
    expect(hass.notice.value).toMatch(/^Something went wrong/);
  });
});

describe("setOn", () => {
  it.each([
    ["light.dining_pendant", true, "light", "turn_on"],
    ["switch.office_desk", false, "switch", "turn_off"],
    ["input_boolean.guest_mode", true, "input_boolean", "turn_on"],
    ["automation.home_away", false, "automation", "turn_off"],
  ])("%s -> %s: %s.%s", async (id, on, domain, service) => {
    const { hass, connection, callService } = await load();
    await hass.start();
    await hass.setOn(id, on);
    expect(callService).toHaveBeenCalledExactlyOnceWith(connection, domain, service, {}, { entity_id: id });
  });

  it("switches several entities of one domain in one action", async () => {
    const { hass, connection, callService } = await load();
    await hass.start();
    const ids = ["light.office_ceiling", "light.guest_ceiling"];
    await hass.setOn(ids, false);
    expect(callService).toHaveBeenCalledExactlyOnceWith(connection, "light", "turn_off", {}, { entity_id: ids });
  });
});

describe("usable", () => {
  it("needs the hub online and the device reachable", async () => {
    const { hass, connection } = await load();
    await hass.start();
    expect(hass.usable(entity("light.x", "off"))).toBe(true);
    expect(hass.usable(entity("light.x", "unavailable"))).toBe(false);
    expect(hass.usable(undefined)).toBe(false);
    connection.fire("disconnected");
    expect(hass.usable(entity("light.x", "off"))).toBe(false);
  });
});
