// Connection to Home Assistant: sign-in, live entity states, reconnects.
//
// The app has no backend. It logs in with Home Assistant's own OAuth flow,
// reads states over the WebSocket API and sends actions back the same way.
// Components read the signals below and change things with `call`.

import { signal } from "@preact/signals";
import {
  type Auth,
  type AuthData,
  type Connection,
  type HassEntities,
  callService,
  createConnection,
  ERR_INVALID_AUTH,
  ERR_INVALID_AUTH_CALLBACK,
  getAuth,
  subscribeEntities,
} from "home-assistant-js-websocket";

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
const RETRY_MS = 5000;

let auth: Auth | undefined;
let connection: Connection | undefined;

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
  try {
    // Uses the code in the URL (just back from the login page) or stored tokens.
    auth = await getAuth({ hassUrl, saveTokens, loadTokens });
    cleanCallbackUrl();
    connection = await createConnection({ auth });
  } catch (err) {
    if (err === ERR_INVALID_AUTH || err === ERR_INVALID_AUTH_CALLBACK) {
      toSignedOut();
      return;
    }
    // Hub unreachable (Mac mini restarting, Wi-Fi down). Keep trying.
    status.value = "offline";
    setTimeout(connect, RETRY_MS);
    return;
  }

  // After the first connection the library reconnects by itself.
  connection.addEventListener("disconnected", () => {
    status.value = "offline";
  });
  connection.addEventListener("ready", () => {
    status.value = "online";
  });
  connection.addEventListener("reconnect-error", (_conn, err) => {
    if (err === ERR_INVALID_AUTH) toSignedOut();
  });
  subscribeEntities(connection, (states) => {
    entities.value = states;
    loaded.value = true;
  });
  status.value = "online";
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function say(text: string) {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = null;
  }, 5000);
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
  const [domain, service] = action.split(".");
  try {
    await callService(connection, domain, service, data, { entity_id: entityId });
    return true;
  } catch (err) {
    const reason = typeof err === "object" && err !== null && "message" in err ? String(err.message) : null;
    say(reason ? `That did not work: ${reason}` : "Could not reach the hub. Nothing was changed.");
    return false;
  }
}

/** Called once at startup. */
export async function start() {
  setInterval(() => {
    now.value = Date.now();
  }, 30_000);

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
    await auth?.revoke();
  } catch {
    // Offline: the token stays valid on the hub, but this device forgets it.
  }
  toSignedOut();
}
