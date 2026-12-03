// Pure functions that turn Home Assistant states into what the UI shows.
// No DOM and no network here, so all of it is unit tested (model.test.ts).

import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
import type { Status } from "./hass";
import type { Device, Room } from "./home";

export type Tone =
  | "idle" // off, closed, docked: nothing to notice
  | "active" // on, open, running
  | "alert"
  | "gone"; // unavailable or not set up yet

export interface Described {
  text: string;
  tone: Tone;
}

export type RGB = readonly [number, number, number];

/** Has no usable state: not paired yet, or it cannot be reached (bulb off at the wall, internet down). */
export const isGone = (entity: HassEntity | undefined): boolean =>
  entity === undefined || entity.state === "unavailable" || entity.state === "unknown";

// --- Light and colour -------------------------------------------------------

/** The white range of the bulbs (plan.md section 3), used when a light does not report its own. */
export const MIN_KELVIN = 2200;
export const MAX_KELVIN = 6500;
const DEFAULT_KELVIN = 2700;

/**
 * Warm white only (plan.md): amber at 2200K to a soft neutral at 6500K.
 * The warmth slider's gradient in styles.css uses the same colours
 * (styles.test.ts keeps them equal).
 */
type Stop = readonly [kelvin: number, colour: RGB];
export const TINT_STOPS: readonly [Stop, ...Stop[]] = [
  [MIN_KELVIN, [226, 150, 78]],
  [2700, [232, 172, 104]],
  [4000, [236, 208, 164]],
  [MAX_KELVIN, [226, 230, 236]],
];

export function tint(kelvin: number | null): RGB {
  const k = Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin ?? DEFAULT_KELVIN));
  let [k0, c0] = TINT_STOPS[0];
  for (const [k1, c1] of TINT_STOPS.slice(1)) {
    if (k <= k1) return mix(c0, c1, (k - k0) / (k1 - k0));
    [k0, c0] = [k1, c1];
  }
  return c0;
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  const channel = (from: number, to: number) => Math.round(from + (to - from) * t);
  return [channel(a[0], b[0]), channel(a[1], b[1]), channel(a[2], b[2])];
}

export const rgbCss = ([red, green, blue]: RGB) => `rgb(${red} ${green} ${blue})`;

export interface RoomLight {
  /** Lights that are on / lights in the room. */
  on: number;
  total: number;
  /** 0 = dark, 1 = every light at full brightness. */
  level: number;
  /** Average colour temperature of the lights that are on. */
  kelvin: number | null;
}

export function roomLight(room: Room, entities: HassEntities): RoomLight {
  const lights = room.devices.filter((device) => device.kind === "light");
  let on = 0;
  let brightness = 0;
  let kelvinSum = 0;
  let kelvinCount = 0;
  for (const light of lights) {
    const entity = entities[light.id];
    if (entity?.state !== "on") continue;
    on++;
    brightness += (entity.attributes.brightness ?? 255) / 255;
    if (typeof entity.attributes.color_temp_kelvin === "number") {
      kelvinSum += entity.attributes.color_temp_kelvin;
      kelvinCount++;
    }
  }
  return {
    on,
    total: lights.length,
    level: lights.length ? brightness / lights.length : 0,
    kelvin: kelvinCount ? kelvinSum / kelvinCount : null,
  };
}

/** A room with its lights off. Equal to `--room` in styles.css (styles.test.ts keeps them equal). */
export const ROOM_DARK: RGB = [27, 28, 30];

// How far a lit room moves from dark towards its lights' colour, and how
// strong the glow around it is: a floor, so a single dim lamp still shows,
// plus a share of the room's brightness.
const FILL = { floor: 0.14, range: 0.34 };
const HALO = { floor: 0.18, range: 0.3 };

/** Fill colour of a room on the plan: matte dark, warming up with its lights. */
export function roomFill(light: RoomLight): string {
  if (!light.on) return rgbCss(ROOM_DARK);
  return rgbCss(mix(ROOM_DARK, tint(light.kelvin), FILL.floor + FILL.range * light.level));
}

/** The soft light spilling around a lit room: its colour and how strong it is (0 = none). */
export function roomHalo(light: RoomLight): { fill: string; opacity: number } {
  return { fill: rgbCss(tint(light.kelvin)), opacity: light.on ? HALO.floor + HALO.range * light.level : 0 };
}

export function lightsOn(rooms: Room[], entities: HassEntities): number {
  return rooms.reduce((count, room) => count + roomLight(room, entities).on, 0);
}

// --- Texts ------------------------------------------------------------------

/** "1 light on", "3 lights on"; `none` when there are none. */
export function lightsText(on: number, none = "lights off"): string {
  if (on === 0) return none;
  return on === 1 ? "1 light on" : `${on} lights on`;
}

/** What a screen reader says for a room on the plan. A room without lights is just its name. */
export function roomLabel(room: Room, light: RoomLight): string {
  return light.total ? `${room.name}, ${lightsText(light.on)}` : room.name;
}

/** The quiet line under the title: how many lights are on and how warm it is inside. */
export function homeSummary(on: number, temperature: HassEntity | undefined): string {
  const lights = lightsText(on, "All lights off");
  const inside = degrees(temperature?.state);
  return inside ? `${lights} · ${inside} inside` : lights;
}

const CONNECTION: Record<Status, string> = {
  starting: "Connecting",
  "signed-out": "Signed out",
  connecting: "Connecting",
  online: "Live",
  offline: "Offline",
};

/** One word for the connection, shown next to the dot in the header. */
export const connectionLabel = (status: Status) => CONNECTION[status];

export function ago(iso: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (!(minutes >= 1)) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function degrees(value: unknown): string | null {
  const number = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(number)) return null;
  return `${Math.round(number * 10) / 10}°`;
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");

const VACUUM: Record<string, Described> = {
  docked: { text: "Docked", tone: "idle" },
  idle: { text: "Stopped", tone: "idle" },
  cleaning: { text: "Cleaning", tone: "active" },
  paused: { text: "Paused", tone: "active" },
  returning: { text: "Returning to dock", tone: "active" },
  error: { text: "Needs attention", tone: "alert" },
};

const ALERT: Record<string, Described> = {
  ok: { text: "All clear", tone: "idle" },
  pre_alert: { text: "Early warning", tone: "alert" },
  alert: { text: "Alert", tone: "alert" },
};

/** A power reading as text ("450 W"), or null if there is none. */
export function watts(entity: HassEntity | undefined): string | null {
  const value = Number.parseFloat(entity?.state ?? "");
  if (!Number.isFinite(value)) return null;
  return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} W`;
}

/**
 * One line of text for a device, plus how much attention it deserves.
 * `power` is the plug's power reading, when it has one.
 */
export function describeDevice(
  device: Device,
  entity: HassEntity | undefined,
  nowMs: number,
  power?: HassEntity,
): Described {
  if (entity === undefined) return { text: "Not set up", tone: "gone" };
  if (entity.state === "unavailable") return { text: "Unavailable", tone: "gone" };
  const { state, attributes } = entity;
  // Event entities are "unknown" until the first press; that is handled below.
  if (state === "unknown" && device.kind !== "button") return { text: "Unknown", tone: "gone" };

  switch (device.kind) {
    case "light": {
      if (state !== "on") return { text: "Off", tone: "idle" };
      const parts = ["On"];
      if (typeof attributes.brightness === "number") parts.push(`${Math.round((attributes.brightness / 255) * 100)}%`);
      if (typeof attributes.color_temp_kelvin === "number") parts.push(`${attributes.color_temp_kelvin}K`);
      return { text: parts.join(" · "), tone: "active" };
    }
    case "cover": {
      if (state === "closed") return { text: "Closed", tone: "idle" };
      if (state === "opening" || state === "closing") return { text: sentence(state), tone: "active" };
      const position = attributes.current_position;
      const partly = typeof position === "number" && position < 100;
      return { text: partly ? `Open ${position}%` : "Open", tone: "idle" };
    }
    case "climate": {
      if (state === "off") return { text: "Off", tone: "idle" };
      const target = degrees(attributes.temperature);
      return { text: target ? `${modeLabel(state)} to ${target}` : modeLabel(state), tone: "active" };
    }
    case "plug": {
      if (state !== "on") return { text: "Off", tone: "idle" };
      const reading = watts(power);
      return { text: reading ? `On · ${reading}` : "On", tone: "active" };
    }
    case "door":
      return state === "on" ? { text: "Open", tone: "active" } : { text: "Closed", tone: "idle" };
    case "motion":
      return state === "on"
        ? { text: "Motion now", tone: "active" }
        : { text: `Clear · ${ago(entity.last_changed, nowMs)}`, tone: "idle" };
    case "temperature": {
      const text = degrees(state);
      return text ? { text, tone: "idle" } : { text: "No reading", tone: "gone" };
    }
    case "button": {
      // Event entities: the state is the time of the last press.
      if (state === "unknown") return { text: "Not pressed yet", tone: "idle" };
      const press = typeof attributes.event_type === "string" ? sentence(attributes.event_type) : "Pressed";
      return { text: `${press} · ${ago(state, nowMs)}`, tone: "idle" };
    }
    case "vacuum":
      return VACUUM[state] ?? { text: sentence(state), tone: "idle" };
    case "alert":
      return ALERT[state] ?? { text: sentence(state), tone: "gone" };
    case "person":
      if (state === "home") return { text: "Home", tone: "idle" };
      if (state === "not_home") return { text: "Away", tone: "idle" };
      return { text: sentence(state), tone: "idle" };
  }
}

// --- Controls ---------------------------------------------------------------
// What a control shows and what it may send, read from the entity's own
// attributes so real devices and the bench's fakes behave the same.

/** Can be commanded. `unknown` counts: the first command gives it a state. */
export const canControl = (entity: HassEntity | undefined): entity is HassEntity =>
  entity !== undefined && entity.state !== "unavailable";

export interface LightControl {
  on: boolean;
  /** 1-100, null while off. */
  brightness: number | null;
  kelvin: number | null;
  minKelvin: number;
  maxKelvin: number;
  dimmable: boolean;
  /** Has a warm-to-cool white range. Colour is never offered (plan.md: warm white only). */
  tunable: boolean;
}

export function lightControl(entity: HassEntity): LightControl {
  const { attributes } = entity;
  const modes: string[] = Array.isArray(attributes.supported_color_modes) ? attributes.supported_color_modes : [];
  const on = entity.state === "on";
  return {
    on,
    brightness:
      on && typeof attributes.brightness === "number"
        ? Math.max(1, Math.round((attributes.brightness / 255) * 100))
        : null,
    kelvin: on && typeof attributes.color_temp_kelvin === "number" ? attributes.color_temp_kelvin : null,
    minKelvin: typeof attributes.min_color_temp_kelvin === "number" ? attributes.min_color_temp_kelvin : MIN_KELVIN,
    maxKelvin: typeof attributes.max_color_temp_kelvin === "number" ? attributes.max_color_temp_kelvin : MAX_KELVIN,
    dimmable: modes.some((mode) => mode !== "onoff"),
    tunable: modes.includes("color_temp"),
  };
}

// Home Assistant's CoverEntityFeature bits.
const COVER_SET_POSITION = 4;
const COVER_STOP = 8;

export interface CoverControl {
  /** 0 = closed, 100 = open; null if the cover does not report it. */
  position: number | null;
  /** Where the position slider stands: the reported position, or the nearest end. */
  sliderPosition: number;
  closed: boolean;
  fullyOpen: boolean;
  moving: boolean;
  canSetPosition: boolean;
  canStop: boolean;
}

export function coverControl(entity: HassEntity): CoverControl {
  const { state, attributes } = entity;
  const features = typeof attributes.supported_features === "number" ? attributes.supported_features : 0;
  const position = typeof attributes.current_position === "number" ? attributes.current_position : null;
  return {
    position,
    sliderPosition: position ?? (state === "closed" ? 0 : 100),
    closed: state === "closed",
    fullyOpen: state === "open" && (position === null || position >= 100),
    moving: state === "opening" || state === "closing",
    canSetPosition: (features & COVER_SET_POSITION) !== 0,
    canStop: (features & COVER_STOP) !== 0,
  };
}

const MODE_ORDER = ["off", "cool", "heat", "heat_cool", "auto", "dry", "fan_only"];
const MODE_LABELS: Record<string, string> = {
  off: "Off",
  cool: "Cool",
  heat: "Heat",
  heat_cool: "Auto",
  auto: "Auto",
  dry: "Dry",
  fan_only: "Fan",
};

/** An AC mode in a word ("Cool", "Fan"). The one place a mode becomes text. */
export const modeLabel = (mode: string) => MODE_LABELS[mode] ?? sentence(mode);

/** Running in some mode (not off, and reachable). */
export const climateOn = (entity: HassEntity | undefined): entity is HassEntity =>
  entity !== undefined && !isGone(entity) && entity.state !== "off";

/** The AC next to a room's temperature on the plan: "Cool 24°"; null while it is off. */
export function climateBadge(entity: HassEntity | undefined): { text: string; mode: string } | null {
  if (!climateOn(entity)) return null;
  const target = degrees(entity.attributes.temperature);
  return { text: target ? `${modeLabel(entity.state)} ${target}` : modeLabel(entity.state), mode: entity.state };
}

export interface ClimateControl {
  mode: string;
  /** The modes the unit offers, Off first. */
  modes: string[];
  target: number | null;
  min: number;
  max: number;
  step: number;
}

export function climateControl(entity: HassEntity): ClimateControl {
  const { attributes } = entity;
  const offered: string[] = Array.isArray(attributes.hvac_modes) ? attributes.hvac_modes : [];
  const rank = (mode: string) => (MODE_ORDER.includes(mode) ? MODE_ORDER.indexOf(mode) : MODE_ORDER.length);
  return {
    mode: entity.state,
    modes: [...offered].sort((a, b) => rank(a) - rank(b)),
    target: typeof attributes.temperature === "number" ? attributes.temperature : null,
    min: typeof attributes.min_temp === "number" ? attributes.min_temp : 16,
    max: typeof attributes.max_temp === "number" ? attributes.max_temp : 30,
    step:
      typeof attributes.target_temp_step === "number" && attributes.target_temp_step > 0
        ? attributes.target_temp_step
        : 1,
  };
}

/** The target one step warmer (+1) or cooler (-1), kept inside the unit's range. */
export function stepTarget(control: ClimateControl, from: number, direction: 1 | -1): number {
  const next = Math.round((from + direction * control.step) / control.step) * control.step;
  return Math.min(control.max, Math.max(control.min, next));
}

// --- Routines ---------------------------------------------------------------

/** Home Assistant's time ("07:30:00") as an <input type="time"> value ("07:30"); null if unset. */
export function timeValue(state: string | undefined): string | null {
  const match = /^(\d{2}):(\d{2})/.exec(state ?? "");
  return match ? `${match[1]}:${match[2]}` : null;
}

/** "Ran 5 min ago" / "Not run yet" for an automation. */
export function lastRan(entity: HassEntity | undefined, nowMs: number): string {
  const last = entity?.attributes.last_triggered;
  return typeof last === "string" && last ? `Ran ${ago(last, nowMs)}` : "Not run yet";
}
