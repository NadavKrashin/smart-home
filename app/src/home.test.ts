// docs/plan.md is the source of truth. These tests fail when home.ts drifts
// from the plan's naming convention or floor plan coordinates, or contradicts
// itself. To add a device, scene, routine or time: add it to plan.md first,
// then to home.ts.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALERT_SENSOR,
  AWAY,
  allDevices,
  doorMarks,
  GUEST_MODE,
  HOLIDAY_MODE,
  HOME_TEMPERATURE,
  KIND_DOMAIN,
  modes,
  rooms,
  routines,
  SETUP_AUTOMATIONS,
  SHELTER_ROOM,
  scenes,
  statusDevices,
  times,
  WAKE_TIME,
} from "./home";

const plan = readFileSync(new URL("../../docs/plan.md", import.meta.url), "utf8");

/** The text under a "### title" heading of plan.md, up to the next heading of that level or higher. */
function section(title: string): string {
  const heading = `### ${title}\n`;
  const start = plan.indexOf(heading);
  expect(start, `section "${title}" in plan.md`).toBeGreaterThan(-1);
  const rest = plan.slice(start + heading.length);
  const end = rest.search(/^#{1,3} /m);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The parts of a section by their "#### title"; the text before the first one is under "". */
function parts(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  let title = "";
  // Splitting on a pattern with a group gives: text, title, text, title, text...
  for (const [index, value] of text.split(/^#### (.*)$/m).entries()) {
    if (index % 2 === 1) title = value.trim();
    else found[title] = value;
  }
  return found;
}

/** Every `domain.name` written in backticks, once. */
const entityIds = (text: string) => [
  ...new Set([...text.matchAll(/`([a-z_]+\.[a-z0-9_]+)`/g)].flatMap((match) => match.slice(1))),
];

const domainOf = (id: string) => id.slice(0, id.indexOf("."));
const sorted = (ids: string[]) => [...ids].sort();

describe("home.ts matches docs/plan.md", () => {
  // The convention lists the paired devices first, then the entities that
  // ha-config/ defines itself (scenes, helpers, routines). A third part,
  // entities that integrations create, is not the app's business.
  const convention = parts(section("Naming convention"));
  const paired = entityIds(convention[""] ?? "");
  const defined = entityIds(convention["Entities the config defines"] ?? "");
  const withDomain = (domain: string) => defined.filter((id) => domainOf(id) === domain);

  it("finds both lists in the plan", () => {
    expect(paired.length, "paired devices").toBeGreaterThan(0);
    expect(defined.length, '"Entities the config defines"').toBeGreaterThan(0);
  });

  it("uses exactly the device entity ids of the naming convention", () => {
    const used = allDevices.flatMap((device) => (device.power ? [device.id, device.power] : [device.id]));
    expect(sorted(used)).toEqual(sorted(paired));
  });

  it("has a toggle for every routine, and only for routines the plan names", () => {
    const planned = withDomain("automation").filter((id) => !SETUP_AUTOMATIONS.includes(id));
    expect(planned.length).toBeGreaterThan(0);
    expect(sorted(routines.map((routine) => routine.id))).toEqual(sorted(planned));
    expect(defined).toEqual(expect.arrayContaining(SETUP_AUTOMATIONS));
  });

  it("has a picker for every time the plan names", () => {
    const planned = withDomain("input_datetime");
    expect(planned.length).toBeGreaterThan(0);
    expect(sorted(times.map((time) => time.id))).toEqual(sorted(planned));
    expect(planned).toContain(WAKE_TIME);
  });

  it("has a switch for every mode the plan names", () => {
    const planned = withDomain("input_boolean");
    expect(sorted(modes.map((mode) => mode.id))).toEqual(sorted(planned));
    expect(planned).toEqual(expect.arrayContaining([GUEST_MODE, HOLIDAY_MODE]));
  });

  it("has a button for every scene script, and only for scenes the plan names", () => {
    const scripts = defined.filter((id) => id.startsWith("script.scene_"));
    expect(scripts.length).toBeGreaterThan(0);
    expect(sorted(scenes.filter((scene) => !scene.toggle).map((scene) => scene.id))).toEqual(sorted(scripts));
    // Guest mode is the one scene that is a switch.
    expect(scenes.filter((scene) => scene.toggle).map((scene) => scene.id)).toEqual([GUEST_MODE]);
    expect(scripts).toContain(AWAY);
  });

  it("uses exactly the rooms and rectangles of the floor plan table", () => {
    const planned: Record<string, number[][]> = {};
    for (const [, name = "", rectangles = ""] of section("Floor plan coordinates").matchAll(
      /^\| (.+?) \| (.*\[.*) \|$/gm,
    )) {
      planned[name] = [...rectangles.matchAll(/\[(-?\d+),(-?\d+)\]×\[(-?\d+),(-?\d+)\]/g)].map((rect) =>
        rect.slice(1).map(Number),
      );
    }
    const drawn = Object.fromEntries(
      rooms.map((room) => [room.plan, room.rects.map((rect) => [rect.x0, rect.x1, rect.y0, rect.y1])]),
    );
    expect(Object.keys(planned).length).toBeGreaterThan(0);
    expect(drawn).toEqual(planned);
  });
});

describe("home.ts is consistent with itself", () => {
  const deviceIds = allDevices.map((device) => device.id);

  it("lists every device, scene, routine and time once", () => {
    for (const ids of [deviceIds, scenes.map((scene) => scene.id), routines.map((routine) => routine.id)]) {
      expect(new Set(ids).size).toBe(ids.length);
    }
    const timeIds = times.map((time) => time.id);
    expect(new Set(timeIds).size).toBe(timeIds.length);
  });

  it("gives every device the entity domain of its kind", () => {
    // The controls pick their actions from the kind (a "light" gets
    // light.turn_on), so a kind on the wrong domain would send actions that
    // Home Assistant refuses.
    for (const device of allDevices) {
      expect(domainOf(device.id), `${device.id} is a ${device.kind}`).toBe(KIND_DOMAIN[device.kind]);
    }
  });

  it("only marks doors that exist as door sensors", () => {
    const doors = allDevices.filter((device) => device.kind === "door").map((device) => device.id);
    expect(sorted(doorMarks.map((mark) => mark.id))).toEqual(sorted(doors));
  });

  it("names a shelter room, an alert sensor and a home temperature that exist", () => {
    expect(rooms.map((room) => room.id)).toContain(SHELTER_ROOM);
    expect(deviceIds).toContain(ALERT_SENSOR);
    expect(deviceIds).toContain(HOME_TEMPERATURE);
  });

  it("lists home-level facts once each", () => {
    // `device()` already threw at import if one of them were not a device.
    const ids = statusDevices.map((device) => device.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only pauses a scene by a mode that exists", () => {
    const paused = scenes.flatMap((scene) => (scene.pausedBy ? [scene.pausedBy] : []));
    expect(paused.length).toBeGreaterThan(0);
    for (const mode of paused) expect(modes).toContain(mode);
  });
});
