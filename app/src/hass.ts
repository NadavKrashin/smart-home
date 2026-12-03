// Connection to Home Assistant: sign-in, live entity states, reconnects.
//
// The app has no backend. It logs in with Home Assistant's own OAuth flow,
// reads states over the WebSocket API and sends actions back the same way.
// Components read the signals below and change things with `call` (or its
// shorthand `setOn`); nothing else in the app talks to the hub.

import { signal } from "@preact/signals";
import {
  type Auth,
  type AuthData,
  type Connection,
  callService,
  createConnection,
  ERR_INVALID_AUTH,
  ERR_INVALID_AUTH_CALLBACK,
  getAuth,
  type HassEntities,
  type HassEntity,
  isConnectionLost,
  subscribeEntities,
} from "home-assistant-js-websocket";
import { canControl } from "./model";

export type Status =
  | "starting" // deciding whether we have a login
  | "signed-out"
  | "connecting" // first connection attempt
  | "online"
  | "offline"; // hub unreachable; retrying. `entities` keeps the last known states.

export const status = signal<Status>("starting");
export const entities = signal<HassEntities>({});
/** False until the first states arrive, so the UI can tell "off" from "not loaded yet". */
export const loaded = signal(false);
/** Wall clock, refreshed twice a minute, for "5 min ago" texts. */
export const now = signal(Date.now());
/** One line shown for a few seconds when an action could not be carried out. */
export const notice = signal<string | null>(null);

// In production the app is served by Home Assistant itself, so the hub is this
// origin. `npm run dev` runs on another port and talks to the test bench.
const hassUrl: string =
  import.meta.env.VITE_HASS_URL ?? (import.meta.env.DEV ? "http://localhost:8123" : location.origin);

const TOKENS_KEY = "home.tokens";

/** Milliseconds. */
export const TIMING = {
  /** Between attempts to reach a hub that was down when the app opened. */
  retry: 5_000,
  /** Between checks that a quiet connection is still alive. */
  heartbeat: 30_000,
  /** How long the hub may take to answer such a check. */
  ping: 8_000,
  /** How long the hub may take to answer an action. */
  call: 10_000,
  /** How long a notice stays on screen. */
  notice: 5_000,
  /** Between refreshes of `now`. */
  clock: 30_000,
} as const;

let auth: Auth | undefined;
let connection: Connection | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
// Signing out bumps this, so a connection attempt that was still under way
// notices that it is no longer wanted.
let session = 0;

const saveTokens = (tokens: AuthData | null) => {
  if (tokens) localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  else localStorage.removeItem(TOKENS_KEY);
};

const loadTokens = async (): Promise<AuthData | null | undefined> => {
  try {
    return JSON.parse(localStorage.getItem(TOKENS_KEY) ?? "null");
  } catch {
    return null;
  }
};

/** Remove ?auth_callback=1&code=...&state=... after Home Assistant sends us back. */
function cleanCallbackUrl() {
  const url = new URL(location.href);
  if (!url.searchParams.has("auth_callback")) return;
  for (const key of ["auth_callback", "code", "state", "storeToken"]) url.searchParams.delete(key);
  history.replaceState(null, "", url);
}

function toSignedOut() {
  session++;
  clearTimeout(retryTimer);
  connection?.close();
  connection = undefined;
  auth = undefined;
  saveTokens(null);
  cleanCallbackUrl();
  entities.value = {};
  loaded.value = false;
  notice.value = null;
  status.value = "signed-out";
}

async function connect() {
  const mine = session;
  const wanted = () => mine === session;
  let fresh: Connection;
  try {
    // Uses the code in the URL (just back from the login page) or stored tokens.
    const login = await getAuth({ hassUrl, saveTokens, loadTokens });
    if (!wanted()) return;
    auth = login;
    cleanCallbackUrl();
    fresh = await createConnection({ auth: login });
    if (!wanted()) {
      fresh.close();
      return;
    }
  } catch (err) {
    if (!wanted()) return;
    if (err === ERR_INVALID_AUTH || err === ERR_INVALID_AUTH_CALLBACK) {
      toSignedOut();
      return;
    }
    // Hub unreachable (Mac mini restarting, Wi-Fi down). Keep trying.
    status.value = "offline";
    retryTimer = setTimeout(() => void connect(), TIMING.retry);
    return;
  }

  // After the first connection the library reconnects by itself.
  connection = fresh;
  fresh.addEventListener("disconnected", () => {
    status.value = "offline";
  });
  fresh.addEventListener("ready", () => {
    status.value = "online";
  });
  fresh.addEventListener("reconnect-error", (_conn, err) => {
    if (err === ERR_INVALID_AUTH) toSignedOut();
  });
  subscribeEntities(fresh, (states) => {
    entities.value = states;
    loaded.value = true;
  });
  status.value = "online";
}

const timedOut = Symbol("timed out");

/** `promise`, but rejecting with `timedOut` if it has not settled after `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timedOut), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let checking = false;

/**
 * Ask the hub for a sign of life. The library only notices a socket that is
 * closed properly; a hub that loses power, or a tablet waking from sleep, can
 * leave a dead socket that still looks open. Without this the app would keep
 * saying "Live" over frozen states.
 */
async function checkAlive() {
  const checked = connection;
  if (!checked || status.value !== "online" || checking) return;
  checking = true;
  try {
    await within(checked.ping(), TIMING.ping);
  } catch {
    if (connection === checked && status.value === "online") {
      status.value = "offline";
      // Drop the dead socket; the library then reconnects like after any loss.
      checked.reconnect(true);
    }
  } finally {
    checking = false;
  }
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** Show one line for a few seconds. */
export function say(text: string) {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = null;
  }, TIMING.notice);
}

/** Why an action failed, in one line. */
function failure(err: unknown): string {
  // Sent, but the answer never came: the hub may or may not have done it.
  if (err === timedOut) return "The hub did not answer. The change could not be confirmed.";
  if (isConnectionLost(err)) return "The connection dropped. The change could not be confirmed.";
  // Home Assistant refused or the device failed: `{ code, message }`.
  const reason = typeof err === "object" && err !== null && "message" in err ? String(err.message) : null;
  return reason ? `That did not work: ${reason}` : "That did not work.";
}

/**
 * Run a Home Assistant action on one or more entities, e.g.
 * `call("light.turn_on", "light.dining_pendant", { brightness_pct: 40 })`.
 *
 * The UI does not guess the result: it changes when Home Assistant reports the
 * new state. A failure shows one line and resolves to false.
 */
export async function call(
  action: string,
  entityId: string | string[],
  data: Record<string, unknown> = {},
): Promise<boolean> {
  if (!connection || status.value !== "online") {
    say("Hub offline. Nothing was changed.");
    return false;
  }
  const [domain = "", service = ""] = action.split(".");
  try {
    await within(callService(connection, domain, service, data, { entity_id: entityId }), TIMING.call);
    return true;
  } catch (err) {
    say(failure(err));
    if (err === timedOut) void checkAlive();
    return false;
  }
}

const domainOf = (entityId: string) => entityId.slice(0, entityId.indexOf("."));

/**
 * Switch something on or off: a light, a plug, a mode, a routine. The action is
 * the entity's own (`light.turn_on`, `automation.turn_off`); several entities
 * must share a domain.
 */
export function setOn(entityId: string | string[], on: boolean): Promise<boolean> {
  const first = Array.isArray(entityId) ? (entityId[0] ?? "") : entityId;
  return call(`${domainOf(first)}.${on ? "turn_on" : "turn_off"}`, entityId);
}

/**
 * Whether a control for this entity may be used right now: the hub is
 * reachable and so is the device. Reads `status`, so a component that calls
 * this follows the connection.
 */
export const usable = (entity: HassEntity | undefined): entity is HassEntity =>
  status.value === "online" && canControl(entity);

/** Called once at startup. */
export async function start() {
  setInterval(() => {
    now.value = Date.now();
  }, TIMING.clock);
  setInterval(() => void checkAlive(), TIMING.heartbeat);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkAlive();
  });
  // A bug must not fail silently on a tablet nobody is debugging.
  window.addEventListener("unhandledrejection", () => say("Something went wrong. If it keeps happening, reload."));

  const backFromLogin = new URLSearchParams(location.search).has("auth_callback");
  if (!backFromLogin && !(await loadTokens())) {
    status.value = "signed-out";
    return;
  }
  status.value = "connecting";
  await connect();
}

/** Go to Home Assistant's login page; it sends the browser back here. */
export async function signIn() {
  await getAuth({ hassUrl, saveTokens });
}

export async function signOut() {
  try {
    if (auth) await within(auth.revoke(), TIMING.ping);
  } catch {
    // Offline: the token stays valid on the hub, but this device forgets it.
  }
  toSignedOut();
}
