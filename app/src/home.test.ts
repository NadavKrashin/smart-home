// docs/plan.md is the source of truth. These tests fail when home.ts drifts
// from the plan's naming convention or floor plan coordinates.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allDevices, doorMarks, rooms } from "./home";

const plan = readFileSync(new URL("../../docs/plan.md", import.meta.url), "utf8");

function section(title: string): string {
  const start = plan.indexOf(`### ${title}\n`);
  expect(start, `section "${title}" in plan.md`).toBeGreaterThan(-1);
  const rest = plan.slice(start + title.length + 5);
  const end = rest.search(/^#{1,3} /m);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("home.ts matches docs/plan.md", () => {
  it("uses exactly the entity ids of the naming convention", () => {
    const planned = [...section("Naming convention").matchAll(/`([a-z_]+\.[a-z0-9_]+)`/g)].map((match) => match[1]);
    expect(planned.length).toBeGreaterThan(0);
    expect(allDevices.map((device) => device.id).sort()).toEqual([...new Set(planned)].sort());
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
