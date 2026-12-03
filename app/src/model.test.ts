import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
import { describe as suite, expect, it } from "vitest";
import { type Device, rooms } from "./home";
import { ago, degrees, describe, lightsOn, roomFill, roomLight, tint } from "./model";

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
const living = rooms.find((room) => room.id === "living")!;

suite("light", () => {
  it("is warm at 2200K, clamps outside the bulbs' range, and never goes blue", () => {
    expect(tint(2200)).toEqual([226, 150, 78]);
    expect(tint(1000)).toEqual(tint(2200));
    expect(tint(9000)).toEqual(tint(6500));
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
    expect(roomFill(roomLight(living, states(entity("light.living_arc_lamp", "unavailable"))))).toBe(dark);
  });

  it("counts lights that are on across rooms", () => {
    expect(lightsOn(rooms, {})).toBe(0);
    expect(
      lightsOn(rooms, states(entity("light.dining_pendant", "on"), entity("light.office_ceiling", "on"))),
    ).toBe(2);
  });
});

suite("texts", () => {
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
    expect(describe(device("x.y", kind), entity("x.y", state, attributes), NOW)).toEqual({ text, tone });
  });

  it("says when motion was last seen", () => {
    const quiet = entity("binary_sensor.office_motion", "off", {}, NOW - 15 * 60_000);
    expect(describe(device(quiet.entity_id, "motion"), quiet, NOW).text).toBe("Clear · 15 min ago");
  });

  it("shows the last button press", () => {
    const pressed = new Date(NOW - 3 * 60_000).toISOString();
    expect(
      describe(device("event.sofa_button", "button"), entity("event.sofa_button", pressed, { event_type: "double" }), NOW),
    ).toEqual({ text: "Double · 3 min ago", tone: "idle" });
    expect(describe(device("event.sofa_button", "button"), entity("event.sofa_button", "unknown"), NOW).text).toBe(
      "Not pressed yet",
    );
  });

  // plan.md section 6: unavailable is a normal state (wall switch off, internet
  // down, device not paired yet), shown as such and never as an error.
  it.each(["light", "cover", "climate", "plug", "door", "motion", "temperature", "vacuum", "alert", "person"] as const)(
    "%s: unavailable, unknown and missing are 'gone', not errors",
    (kind) => {
      const subject = device("x.y", kind);
      expect(describe(subject, entity("x.y", "unavailable"), NOW)).toEqual({ text: "Unavailable", tone: "gone" });
      expect(describe(subject, entity("x.y", "unknown"), NOW)).toEqual({ text: "Unknown", tone: "gone" });
      expect(describe(subject, undefined, NOW)).toEqual({ text: "Not set up", tone: "gone" });
    },
  );
});
