// docs/plan.md is the source of truth. These tests fail when home.ts drifts
// from the plan's naming convention or floor plan coordinates.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allDevices,
  AWAY,
  doorMarks,
  GUEST_MODE,
  HOLIDAY_MODE,
  rooms,
  routines,
  SETUP_AUTOMATIONS,
  scenes,
  times,
  WAKE_TIME,
} from "./home";

const plan = readFileSync(new URL("../../docs/plan.md", import.meta.url), "utf8");

function section(title: string): string {
  const start = plan.indexOf(`### ${title}\n`);
  expect(start, `section "${title}" in plan.md`).toBeGreaterThan(-1);
  const rest = plan.slice(start + title.length + 5);
  const end = rest.search(/^#{1,3} /m);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("home.ts matches docs/plan.md", () => {
  // The convention lists the paired devices first, then, under a "####"
  // heading, the entities that ha-config/ defines itself (scenes, helpers).
  const [paired, defined = ""] = section("Naming convention").split(/^#### .*$/m);
  const ids = (text: string) => [...new Set([...text.matchAll(/`([a-z_]+\.[a-z0-9_]+)`/g)].map((match) => match[1]))];

  it("uses exactly the device entity ids of the naming convention", () => {
    expect(ids(paired).length).toBeGreaterThan(0);
    const used = allDevices.flatMap((device) => (device.power ? [device.id, device.power] : [device.id]));
    expect(used.sort()).toEqual(ids(paired).sort());
  });

  it("has a toggle for every routine, and only for routines the plan names", () => {
    const planned = ids(defined).filter((id) => id.startsWith("automation.") && !SETUP_AUTOMATIONS.includes(id));
    expect(planned.length).toBeGreaterThan(0);
    expect(routines.map((routine) => routine.id).sort()).toEqual(planned.sort());
    expect(ids(defined)).toEqual(expect.arrayContaining([HOLIDAY_MODE, GUEST_MODE, ...SETUP_AUTOMATIONS]));
  });

  it("has a picker for every time the plan names", () => {
    const planned = ids(defined).filter((id) => id.startsWith("input_datetime."));
    expect(times.map((time) => time.id).sort()).toEqual(planned.sort());
    expect(planned).toContain(WAKE_TIME);
  });

  it("has a button for every scene script, and only for scenes the plan names", () => {
    const planned = ids(defined);
    const scripts = planned.filter((id) => id.startsWith("script.scene_"));
    expect(scripts.length).toBe(8);
    expect(scenes.filter((scene) => !scene.toggle).map((scene) => scene.id).sort()).toEqual(scripts.sort());
    expect(scenes.filter((scene) => scene.toggle).map((scene) => scene.id)).toEqual([GUEST_MODE]);
    expect(planned).toContain(GUEST_MODE);
    expect(scenes.map((scene) => scene.id)).toContain(AWAY);
  });

  it("lists every device once", () => {
    const ids = allDevices.map((device) => device.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses exactly the rooms and rectangles of the floor plan table", () => {
    const planned: Record<string, number[][]> = {};
    for (const row of section("Floor plan coordinates").matchAll(/^\| (.+?) \| (.*\[.*) \|$/gm)) {
      planned[row[1]] = [...row[2].matchAll(/\[(-?\d+),(-?\d+)\]×\[(-?\d+),(-?\d+)\]/g)].map((rect) =>
        rect.slice(1).map(Number),
      );
    }
    const drawn = Object.fromEntries(
      rooms.map((room) => [room.plan, room.rects.map((rect) => [rect.x0, rect.x1, rect.y0, rect.y1])]),
    );
    expect(Object.keys(planned).length).toBeGreaterThan(0);
    expect(drawn).toEqual(planned);
  });

  it("only marks doors that exist as door sensors", () => {
    const doors = allDevices.filter((device) => device.kind === "door").map((device) => device.id);
    expect(doorMarks.map((mark) => mark.id).sort()).toEqual(doors.sort());
  });
});
