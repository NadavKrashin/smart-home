// Pure functions that turn Home Assistant states into what the UI shows.
// No DOM and no network here, so all of it is unit tested (model.test.ts).

import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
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

type RGB = [number, number, number];

/** Missing in Home Assistant (not paired yet). */
export const isMissing = (entity: HassEntity | undefined): entity is undefined => entity === undefined;

/** Exists but cannot be reached: bulb switched off at the wall, internet down, ... */
export const isUnavailable = (entity: HassEntity | undefined) =>
  entity !== undefined && (entity.state === "unavailable" || entity.state === "unknown");

// --- Light and colour -------------------------------------------------------

// Warm white only (plan.md): amber at 2200K to a soft neutral at 6500K.
const TINT_STOPS: [number, RGB][] = [
  [2200, [226, 150, 78]],
  [2700, [232, 172, 104]],
  [4000, [236, 208, 164]],
  [6500, [226, 230, 236]],
];
const DEFAULT_KELVIN = 2700;

export function tint(kelvin: number | null): RGB {
  const k = Math.min(6500, Math.max(2200, kelvin ?? DEFAULT_KELVIN));
  for (let i = 1; i < TINT_STOPS.length; i++) {
    const [k0, c0] = TINT_STOPS[i - 1];
    const [k1, c1] = TINT_STOPS[i];
    if (k <= k1) return mix(c0, c1, (k - k0) / (k1 - k0));
  }
  return TINT_STOPS[TINT_STOPS.length - 1][1];
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
}

export const css = ([red, green, blue]: RGB) => `rgb(${red} ${green} ${blue})`;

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

const ROOM_DARK: RGB = [27, 28, 30];

/** Fill colour of a room on the plan: matte dark, warming up with its lights. */
export function roomFill(light: RoomLight): string {
  if (!light.on) return css(ROOM_DARK);
  // A single dim lamp should still be visible, so start at a floor.
  return css(mix(ROOM_DARK, tint(light.kelvin), 0.14 + 0.34 * light.level));
}

export function lightsOn(rooms: Room[], entities: HassEntities): number {
  return rooms.reduce((count, room) => count + roomLight(room, entities).on, 0);
}

// --- Texts ------------------------------------------------------------------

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
export function describe(
  device: Device,
  entity: HassEntity | undefined,
  nowMs: number,
  power?: HassEntity,
): Described {
  if (isMissing(entity)) return { text: "Not set up", tone: "gone" };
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
      return { text: target ? `${sentence(state)} to ${target}` : sentence(state), tone: "active" };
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
    minKelvin: typeof attributes.min_color_temp_kelvin === "number" ? attributes.min_color_temp_kelvin : 2200,
    maxKelvin: typeof attributes.max_color_temp_kelvin === "number" ? attributes.max_color_temp_kelvin : 6500,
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

export const modeLabel = (mode: string) => MODE_LABELS[mode] ?? sentence(mode);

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
    step: typeof attributes.target_temp_step === "number" && attributes.target_temp_step > 0 ? attributes.target_temp_step : 1,
  };
}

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

/** The target one step warmer (+1) or cooler (-1), kept inside the unit's range. */
export function stepTarget(control: ClimateControl, from: number, direction: 1 | -1): number {
  const next = Math.round((from + direction * control.step) / control.step) * control.step;
  return Math.min(control.max, Math.max(control.min, next));
}
