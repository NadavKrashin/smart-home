import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
import { describe, expect, it } from "vitest";
import { type Device, type Room, rooms } from "./home";
import {
  ago,
  canControl,
  climateBadge,
  climateControl,
  climateOn,
  connectionLabel,
  coverControl,
  degrees,
  describeDevice,
  homeSummary,
  isGone,
  lastRan,
  lightControl,
  lightsOn,
  lightsText,
  MAX_KELVIN,
  MIN_KELVIN,
  modeLabel,
  ROOM_DARK,
  rgbCss,
  roomFill,
  roomHalo,
  roomLabel,
  roomLight,
  stepTarget,
  TINT_STOPS,
  timeValue,
  tint,
  watts,
} from "./model";

const NOW = Date.parse("2026-12-03T12:00:00Z");

function entity(entity_id: string, state: string, attributes: Record<string, unknown> = {}, changed = NOW): HassEntity {
  const time = new Date(changed).toISOString();
  return {
    entity_id,
    state,
    attributes,
    last_changed: time,
    last_updated: time,
    context: { id: "", user_id: null, parent_id: null },
  };
}

const states = (...list: HassEntity[]): HassEntities => Object.fromEntries(list.map((e) => [e.entity_id, e]));
const device = (id: string, kind: Device["kind"]): Device => ({ id, kind, label: id });

function room(id: string): Room {
  const found = rooms.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no room "${id}"`);
  return found;
}

const living = room("living");

describe("light", () => {
  it("is warm at 2200K, clamps outside the bulbs' range, and never goes blue", () => {
    expect(tint(MIN_KELVIN)).toEqual([226, 150, 78]);
    expect(tint(1000)).toEqual(tint(MIN_KELVIN));
    expect(tint(9000)).toEqual(tint(MAX_KELVIN));
    // Every stop is hit exactly, and the stops span the bulbs' range in order.
    for (const [kelvin, colour] of TINT_STOPS) expect(tint(kelvin)).toEqual(colour);
    const kelvins = TINT_STOPS.map(([kelvin]) => kelvin);
    expect(kelvins).toEqual([...kelvins].sort((a, b) => a - b));
    expect([kelvins.at(0), kelvins.at(-1)]).toEqual([MIN_KELVIN, MAX_KELVIN]);
    for (const kelvin of [2200, 2700, 3200, 4000, 5000, 6500]) {
      const [red, , blue] = tint(kelvin);
      expect(red + 12, `${kelvin}K`).toBeGreaterThanOrEqual(blue);
    }
  });

  it("summarises a room's lights", () => {
    const light = roomLight(
      living,
      states(
        entity("light.living_arc_lamp", "on", { brightness: 255, color_temp_kelvin: 2700 }),
        entity("light.living_mushroom_lamp", "on", { brightness: 51, color_temp_kelvin: 2200 }),
        entity("light.living_tv_backlight", "off"),
        entity("light.govee_floor_lamp", "unavailable"),
      ),
    );
    expect(light.on).toBe(2);
    expect(light.total).toBe(4);
    expect(light.level).toBeCloseTo((1 + 0.2) / 4);
    expect(light.kelvin).toBe(2450);
  });

  it("keeps a dark room matte and warms a lit one", () => {
    const dark = roomFill(roomLight(living, {}));
    const dim = roomFill(roomLight(living, states(entity("light.living_arc_lamp", "on", { brightness: 26 }))));
    const full = roomFill(
      roomLight(
        living,
        states(
          ...living.devices
            .filter((d) => d.kind === "light")
            .map((d) => entity(d.id, "on", { brightness: 255, color_temp_kelvin: 2700 })),
        ),
      ),
    );
    expect(new Set([dark, dim, full]).size).toBe(3);
    expect(dark).toBe(rgbCss(ROOM_DARK));
    expect(roomFill(roomLight(living, states(entity("light.living_arc_lamp", "unavailable"))))).toBe(dark);
  });

  it("glows around a lit room, more the brighter it is, and not at all around a dark one", () => {
    const lit = (brightness: number) =>
      roomHalo(roomLight(living, states(entity("light.living_arc_lamp", "on", { brightness }))));
    expect(roomHalo(roomLight(living, {})).opacity).toBe(0);
    expect(lit(26).opacity).toBeGreaterThan(0);
    expect(lit(255).opacity).toBeGreaterThan(lit(26).opacity);
    expect(lit(255).opacity).toBeLessThanOrEqual(1);
    expect(lit(255).fill).toMatch(/^rgb\(/);
  });

  it("counts lights that are on across rooms", () => {
    expect(lightsOn(rooms, {})).toBe(0);
    expect(lightsOn(rooms, states(entity("light.dining_pendant", "on"), entity("light.office_ceiling", "on")))).toBe(2);
  });
});

describe("summaries", () => {
  it("counts lights in words", () => {
    expect(lightsText(0)).toBe("lights off");
    expect(lightsText(1)).toBe("1 light on");
    expect(lightsText(3)).toBe("3 lights on");
    expect(lightsText(0, "All lights off")).toBe("All lights off");
  });

  it("names a room for a screen reader", () => {
    const one = roomLight(living, states(entity("light.living_arc_lamp", "on")));
    expect(roomLabel(living, one)).toBe(`${living.name}, 1 light on`);
    expect(roomLabel(living, roomLight(living, {}))).toBe(`${living.name}, lights off`);
    // A room without lights is just its name.
    const bare: Room = { ...living, name: "Balcony", devices: [] };
    expect(roomLabel(bare, roomLight(bare, {}))).toBe("Balcony");
  });

  it("sums up the home in one line", () => {
    expect(homeSummary(0, entity("sensor.t", "24.4"))).toBe("All lights off · 24.4° inside");
    expect(homeSummary(1, entity("sensor.t", "24"))).toBe("1 light on · 24° inside");
    expect(homeSummary(4, entity("sensor.t", "unavailable"))).toBe("4 lights on");
    expect(homeSummary(4, undefined)).toBe("4 lights on");
  });

  it("puts the connection in a word", () => {
    expect(connectionLabel("online")).toBe("Live");
    expect(connectionLabel("offline")).toBe("Offline");
    expect(connectionLabel("connecting")).toBe("Connecting");
    expect(connectionLabel("starting")).toBe("Connecting");
  });

  it("tells a missing or unreachable entity from one with a state", () => {
    expect(isGone(undefined)).toBe(true);
    expect(isGone(entity("light.x", "unavailable"))).toBe(true);
    expect(isGone(entity("light.x", "unknown"))).toBe(true);
    expect(isGone(entity("light.x", "off"))).toBe(false);
  });
});

describe("texts", () => {
  it("formats elapsed time", () => {
    const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
    expect(ago(at(0), NOW)).toBe("just now");
    expect(ago(at(5), NOW)).toBe("5 min ago");
    expect(ago(at(125), NOW)).toBe("2 h ago");
    expect(ago(at(60 * 30), NOW)).toBe("yesterday");
    expect(ago(at(60 * 24 * 3), NOW)).toBe("3 days ago");
    // A clock that is slightly behind the hub must not show negative time.
    expect(ago(at(-2), NOW)).toBe("just now");
  });

  it("formats temperatures", () => {
    expect(degrees("24")).toBe("24°");
    expect(degrees("26.54")).toBe("26.5°");
    expect(degrees("unavailable")).toBeNull();
    expect(degrees(undefined)).toBeNull();
  });

  it.each([
    ["light", "on", { brightness: 102, color_temp_kelvin: 2700 }, "On · 40% · 2700K", "active"],
    ["light", "off", {}, "Off", "idle"],
    ["cover", "open", { current_position: 100 }, "Open", "idle"],
    ["cover", "open", { current_position: 40 }, "Open 40%", "idle"],
    ["cover", "closed", { current_position: 0 }, "Closed", "idle"],
    ["climate", "cool", { temperature: 24 }, "Cool to 24°", "active"],
    ["climate", "off", { temperature: 24 }, "Off", "idle"],
    ["plug", "on", {}, "On", "active"],
    ["door", "on", {}, "Open", "active"],
    ["door", "off", {}, "Closed", "idle"],
    ["motion", "on", {}, "Motion now", "active"],
    ["temperature", "26.5", {}, "26.5°", "idle"],
    ["vacuum", "returning", {}, "Returning to dock", "active"],
    ["vacuum", "error", {}, "Needs attention", "alert"],
    ["alert", "ok", {}, "All clear", "idle"],
    ["alert", "pre_alert", {}, "Early warning", "alert"],
    ["alert", "alert", {}, "Alert", "alert"],
    ["person", "home", {}, "Home", "idle"],
    ["person", "not_home", {}, "Away", "idle"],
  ] as const)("%s %s -> %s", (kind, state, attributes, text, tone) => {
    expect(describeDevice(device("x.y", kind), entity("x.y", state, attributes), NOW)).toEqual({ text, tone });
  });

  it("says when motion was last seen", () => {
    const quiet = entity("binary_sensor.office_motion", "off", {}, NOW - 15 * 60_000);
    expect(describeDevice(device(quiet.entity_id, "motion"), quiet, NOW).text).toBe("Clear · 15 min ago");
  });

  it("shows the last button press", () => {
    const pressed = new Date(NOW - 3 * 60_000).toISOString();
    expect(
      describeDevice(
        device("event.sofa_button", "button"),
        entity("event.sofa_button", pressed, { event_type: "double" }),
        NOW,
      ),
    ).toEqual({ text: "Double · 3 min ago", tone: "idle" });
    expect(
      describeDevice(device("event.sofa_button", "button"), entity("event.sofa_button", "unknown"), NOW).text,
    ).toBe("Not pressed yet");
  });

  // plan.md section 6: unavailable is a normal state (wall switch off, internet
  // down, device not paired yet), shown as such and never as an error.
  it.each(["light", "cover", "climate", "plug", "door", "motion", "temperature", "vacuum", "alert", "person"] as const)(
    "%s: unavailable, unknown and missing are 'gone', not errors",
    (kind) => {
      const subject = device("x.y", kind);
      expect(describeDevice(subject, entity("x.y", "unavailable"), NOW)).toEqual({ text: "Unavailable", tone: "gone" });
      expect(describeDevice(subject, entity("x.y", "unknown"), NOW)).toEqual({ text: "Unknown", tone: "gone" });
      expect(describeDevice(subject, undefined, NOW)).toEqual({ text: "Not set up", tone: "gone" });
    },
  );
});

describe("controls", () => {
  it("can command anything that is not unavailable or missing", () => {
    expect(canControl(entity("light.x", "off"))).toBe(true);
    // An optimistic device before its first command.
    expect(canControl(entity("light.x", "unknown"))).toBe(true);
    expect(canControl(entity("light.x", "unavailable"))).toBe(false);
    expect(canControl(undefined)).toBe(false);
  });

  it("reads a tunable white bulb", () => {
    const bulb = lightControl(
      entity("light.x", "on", {
        brightness: 102,
        color_temp_kelvin: 2700,
        min_color_temp_kelvin: 2200,
        max_color_temp_kelvin: 6500,
        supported_color_modes: ["color_temp"],
      }),
    );
    expect(bulb).toEqual({
      on: true,
      brightness: 40,
      kelvin: 2700,
      minKelvin: 2200,
      maxKelvin: 6500,
      dimmable: true,
      tunable: true,
    });
  });

  it("never shows 0% for a light that is on, and no levels for one that is off", () => {
    const modes = { supported_color_modes: ["color_temp"] };
    expect(lightControl(entity("light.x", "on", { ...modes, brightness: 1 })).brightness).toBe(1);
    const off = lightControl(entity("light.x", "off", { ...modes, brightness: null, color_temp_kelvin: null }));
    expect(off.on).toBe(false);
    expect(off.brightness).toBeNull();
    expect(off.kelvin).toBeNull();
  });

  it("offers only what the light can do, and never colour", () => {
    const plain = lightControl(entity("light.x", "on", { supported_color_modes: ["onoff"] }));
    expect([plain.dimmable, plain.tunable]).toEqual([false, false]);
    const dimmer = lightControl(entity("light.x", "on", { supported_color_modes: ["brightness"] }));
    expect([dimmer.dimmable, dimmer.tunable]).toEqual([true, false]);
    // A colour strip (the Govee lights): brightness and white range, nothing else.
    const strip = lightControl(entity("light.x", "on", { supported_color_modes: ["color_temp", "rgb"] }));
    expect([strip.dimmable, strip.tunable]).toEqual([true, true]);
    expect(Object.keys(strip).some((key) => /rgb|hue|colou?r$/i.test(key))).toBe(false);
  });

  it("reads a curtain", () => {
    const open = coverControl(entity("cover.x", "open", { current_position: 100, supported_features: 15 }));
    expect(open).toEqual({
      position: 100,
      sliderPosition: 100,
      closed: false,
      fullyOpen: true,
      moving: false,
      canSetPosition: true,
      canStop: true,
    });
    const half = coverControl(entity("cover.x", "open", { current_position: 50, supported_features: 15 }));
    expect(half.fullyOpen).toBe(false);
    const closing = coverControl(entity("cover.x", "closing", { current_position: 30, supported_features: 3 }));
    expect([closing.moving, closing.canSetPosition, closing.canStop]).toEqual([true, false, false]);
    // Open/close only, no position reported.
    const simple = coverControl(entity("cover.x", "open", { supported_features: 3 }));
    expect([simple.position, simple.fullyOpen]).toEqual([null, true]);
    // Without a position the slider stands at the end the curtain is at.
    expect(simple.sliderPosition).toBe(100);
    expect(coverControl(entity("cover.x", "closed", { supported_features: 3 })).sliderPosition).toBe(0);
  });

  it("reads the AC, with Off first whatever order the unit reports", () => {
    const ac = climateControl(
      entity("climate.x", "cool", {
        hvac_modes: ["heat", "cool", "off"],
        temperature: 24,
        min_temp: 16,
        max_temp: 30,
        target_temp_step: 1,
      }),
    );
    expect(ac).toEqual({ mode: "cool", modes: ["off", "cool", "heat"], target: 24, min: 16, max: 30, step: 1 });
    expect(ac.modes.map(modeLabel)).toEqual(["Off", "Cool", "Heat"]);
    expect(modeLabel("fan_only")).toBe("Fan");
    expect(modeLabel("something_new")).toBe("Something new");
  });

  it("shows the AC on the plan only while it runs", () => {
    expect(climateBadge(entity("climate.x", "cool", { temperature: 24 }))).toEqual({ text: "Cool 24°", mode: "cool" });
    expect(climateBadge(entity("climate.x", "fan_only"))).toEqual({ text: "Fan", mode: "fan_only" });
    expect(climateBadge(entity("climate.x", "off", { temperature: 24 }))).toBeNull();
    expect(climateBadge(entity("climate.x", "unavailable"))).toBeNull();
    expect(climateBadge(undefined)).toBeNull();
    expect(climateOn(entity("climate.x", "heat"))).toBe(true);
    expect(climateOn(entity("climate.x", "off"))).toBe(false);
  });

  it("steps the target temperature inside the unit's range", () => {
    const ac = climateControl(
      entity("climate.x", "cool", { temperature: 24, min_temp: 16, max_temp: 30, target_temp_step: 0.5 }),
    );
    expect(stepTarget(ac, 24, 1)).toBe(24.5);
    expect(stepTarget(ac, 24, -1)).toBe(23.5);
    expect(stepTarget(ac, 30, 1)).toBe(30);
    expect(stepTarget(ac, 16, -1)).toBe(16);
    // No step reported: whole degrees.
    const bare = climateControl(entity("climate.x", "cool", { temperature: 24 }));
    expect(stepTarget(bare, 24, 1)).toBe(25);
  });
});

describe("plugs and routines", () => {
  const washer: Device = {
    id: "switch.laundry_washer",
    kind: "plug",
    label: "Washer",
    power: "sensor.laundry_washer_power",
  };

  it("shows a plug's watts while it is on", () => {
    const power = entity("sensor.laundry_washer_power", "451.6");
    expect(describeDevice(washer, entity(washer.id, "on"), NOW, power)).toEqual({ text: "On · 452 W", tone: "active" });
    expect(describeDevice(washer, entity(washer.id, "on"), NOW, entity("sensor.x", "2.34"))).toEqual({
      text: "On · 2.3 W",
      tone: "active",
    });
    expect(describeDevice(washer, entity(washer.id, "on"), NOW, entity("sensor.x", "unavailable")).text).toBe("On");
    expect(describeDevice(washer, entity(washer.id, "on"), NOW).text).toBe("On");
    expect(describeDevice(washer, entity(washer.id, "off"), NOW, power).text).toBe("Off");
    expect(watts(undefined)).toBeNull();
  });

  it("turns Home Assistant's time into the time picker's", () => {
    expect(timeValue("07:30:00")).toBe("07:30");
    expect(timeValue("unknown")).toBeNull();
    expect(timeValue(undefined)).toBeNull();
  });

  it("says when a routine last ran", () => {
    const ran = entity("automation.x", "on", { last_triggered: new Date(NOW - 5 * 60_000).toISOString() });
    expect(lastRan(ran, NOW)).toBe("Ran 5 min ago");
    expect(lastRan(entity("automation.x", "on", { last_triggered: null }), NOW)).toBe("Not run yet");
    expect(lastRan(undefined, NOW)).toBe("Not run yet");
  });
});
