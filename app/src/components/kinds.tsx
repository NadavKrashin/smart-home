// What each kind of device looks like in a room's sheet: which group it is
// listed under, the controls it has, and the one-tap action for several of it.
//
// `SHEET` has an entry for every Kind, so a new kind does not compile until it
// is decided here. Kinds without controls are shown as one line of text
// (model.ts `describeDevice`).

import type { HassEntities, HassEntity } from "home-assistant-js-websocket";
import type { ComponentChildren, FunctionComponent } from "preact";
import { call, setOn } from "../hass";
import type { Device, Kind } from "../home";
import { climateControl, coverControl, degrees, lightControl, modeLabel, stepTarget } from "../model";
import { Action, Segmented, Slider, Stepper, Toggle } from "./controls";

/** The headings of a room's sheet, in the order they are shown. */
export const GROUPS = ["Lights", "Curtains", "Climate", "Sensors", "Plugs", "Buttons"] as const;
export type Group = (typeof GROUPS)[number];

export interface ControlsProps {
  device: Device;
  /** The device's state. Controls are only drawn for a device Home Assistant knows. */
  entity: HassEntity;
  /** False while the hub is offline or the device is unavailable: show, but do not offer. */
  usable: boolean;
  /** The row's first line (name and state), with a control at its right end if one is given. */
  head: (control?: ComponentChildren) => ComponentChildren;
}

/** A button over a group that acts on all of its devices at once ("All off"). */
export interface GroupAction {
  label: string;
  run: () => void;
}

interface KindSheet {
  /** The heading it is listed under; null for kinds that are never in a room's sheet. */
  group: Group | null;
  /** Its controls. Without them the row is one line of text. */
  Controls?: FunctionComponent<ControlsProps>;
  /** The group's one-tap action, given the ids that can be commanded right now. */
  groupAction?: (ids: string[], states: HassEntities) => GroupAction;
}

function LightControls({ device, entity, usable, head }: ControlsProps) {
  const light = lightControl(entity);
  return (
    <>
      {head(
        <Toggle on={light.on} label={device.label} disabled={!usable} onChange={(on) => void setOn(device.id, on)} />,
      )}
      {light.on && light.dimmable && (
        <Slider
          label="Brightness"
          name={`${device.label} brightness`}
          kind="brightness"
          min={1}
          max={100}
          value={light.brightness}
          disabled={!usable}
          describe={(value) => `${value}%`}
          onChange={(value) => call("light.turn_on", device.id, { brightness_pct: value })}
        />
      )}
      {light.on && light.tunable && (
        <Slider
          label="Warmth"
          name={`${device.label} warmth`}
          kind="warmth"
          min={light.minKelvin}
          max={light.maxKelvin}
          step={100}
          value={light.kelvin}
          disabled={!usable}
          describe={(value) => `${value}K`}
          onChange={(value) => call("light.turn_on", device.id, { color_temp_kelvin: value })}
        />
      )}
    </>
  );
}

function CoverControls({ device, entity, usable, head }: ControlsProps) {
  const cover = coverControl(entity);
  return (
    <>
      {head(
        <span class="row-actions">
          {cover.moving && cover.canStop && (
            <Action disabled={!usable} onClick={() => void call("cover.stop_cover", device.id)}>
              Stop
            </Action>
          )}
          <Action disabled={!usable || cover.fullyOpen} onClick={() => void call("cover.open_cover", device.id)}>
            Open
          </Action>
          <Action disabled={!usable || cover.closed} onClick={() => void call("cover.close_cover", device.id)}>
            Close
          </Action>
        </span>,
      )}
      {cover.canSetPosition && (
        <Slider
          label="Position"
          name={`${device.label} position`}
          kind="position"
          min={0}
          max={100}
          step={5}
          value={cover.sliderPosition}
          disabled={!usable}
          describe={(value) => (value === 0 ? "Closed" : `${value}% open`)}
          onChange={(value) => call("cover.set_cover_position", device.id, { position: value })}
        />
      )}
    </>
  );
}

function ClimateControls({ device, entity, usable, head }: ControlsProps) {
  const climate = climateControl(entity);
  return (
    <>
      {head()}
      <div class="row-controls">
        <Segmented
          label={`${device.label} mode`}
          options={climate.modes.map((mode) => ({ value: mode, label: modeLabel(mode) }))}
          value={climate.mode}
          disabled={!usable}
          onChange={(mode) => void call("climate.set_hvac_mode", device.id, { hvac_mode: mode })}
        />
        <Stepper
          label={`${device.label} temperature`}
          value={climate.target}
          disabled={!usable || climate.mode === "off"}
          lower="Cooler"
          higher="Warmer"
          next={(from, direction) => stepTarget(climate, from, direction)}
          describe={(value) => degrees(value) ?? ""}
          onChange={(value) => call("climate.set_temperature", device.id, { temperature: value })}
        />
      </div>
    </>
  );
}

function PlugControls({ device, entity, usable, head }: ControlsProps) {
  return head(
    <Toggle
      on={entity.state === "on"}
      label={device.label}
      disabled={!usable}
      onChange={(on) => void setOn(device.id, on)}
    />,
  );
}

/** "All off" while any light is on, otherwise "All on". */
function lightsTogether(ids: string[], states: HassEntities): GroupAction {
  const anyOn = ids.some((id) => states[id]?.state === "on");
  return { label: anyOn ? "All off" : "All on", run: () => void setOn(ids, !anyOn) };
}

/** "Close all" while any curtain is open, otherwise "Open all". */
function coversTogether(ids: string[], states: HassEntities): GroupAction {
  const anyOpen = ids.some((id) => states[id]?.state !== "closed");
  return {
    label: anyOpen ? "Close all" : "Open all",
    run: () => void call(anyOpen ? "cover.close_cover" : "cover.open_cover", ids),
  };
}

export const SHEET: Record<Kind, KindSheet> = {
  light: { group: "Lights", Controls: LightControls, groupAction: lightsTogether },
  cover: { group: "Curtains", Controls: CoverControls, groupAction: coversTogether },
  climate: { group: "Climate", Controls: ClimateControls },
  temperature: { group: "Climate" },
  door: { group: "Sensors" },
  motion: { group: "Sensors" },
  plug: { group: "Plugs", Controls: PlugControls },
  button: { group: "Buttons" },
  // Home-level kinds: in the status list beside the plan, not in a room.
  alert: { group: null },
  vacuum: { group: null },
  person: { group: null },
};
