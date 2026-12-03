// A few colours are written twice: in styles.css, because CSS draws them, and
// in model.ts, because the floor plan computes with them. These tests fail
// when the two drift apart.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type RGB, ROOM_DARK, TINT_STOPS } from "./model";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

/** The declarations of the first rule with exactly this selector. */
function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `rule "${selector}" in styles.css`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
}

const hex = ([red, green, blue]: RGB) => `#${[red, green, blue].map((c) => c.toString(16).padStart(2, "0")).join("")}`;

describe("styles.css matches model.ts", () => {
  it("draws a dark room in the colour the plan computes with", () => {
    const room = /--room:\s*(#[0-9a-f]{6});/.exec(rule(":root"))?.[1];
    expect(room).toBe(hex(ROOM_DARK));
  });

  it("paints the warmth slider with the colours of the lights, warm to cool", () => {
    const gradient = rule('.slider[data-kind="warmth"] input');
    const painted = [...gradient.matchAll(/rgb\((\d+) (\d+) (\d+)/g)].map((match) => match.slice(1).map(Number));
    const stops = TINT_STOPS.map(([, colour]) => [...colour]);
    expect(painted.length).toBeGreaterThanOrEqual(2);
    for (const colour of painted) expect(stops).toContainEqual(colour);
    // Same order as the slider: warmest on the left.
    const order = painted.map((colour) => stops.findIndex((stop) => stop.join() === colour.join()));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect([painted.at(0), painted.at(-1)]).toEqual([stops.at(0), stops.at(-1)]);
  });
});
