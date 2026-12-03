// One room: what is in it, what it is doing, and the controls for it.
// Lights (on, brightness, warmth), curtains, the AC and plugs can be changed;
// sensors and buttons are shown as they are.

import type { HassEntities } from "home-assistant-js-websocket";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { call, entities, now, status } from "../hass";
import type { Device, Kind, Room } from "../home";
import {
  canControl,
  climateControl,
  coverControl,
  degrees,
  describe,
  lightControl,
  modeLabel,
  stepTarget,
} from "../model";
import { Action, Segmented, Slider, Stepper, Toggle } from "./controls";

const GROUPS: [string, Kind[]][] = [
  ["Lights", ["light"]],
  ["Curtains", ["cover"]],
  ["Climate", ["climate", "temperature"]],
  ["Sensors", ["door", "motion"]],
  ["Plugs", ["plug"]],
  ["Buttons", ["button"]],
];

function Row({ device }: { device: Device }) {
  const entity = entities.value[device.id];
  const power = device.power ? entities.value[device.power] : undefined;
  const { text, tone } = describe(device, entity, now.value, power);
  // Stale while offline, and nothing to command while unavailable.
  const usable = canControl(entity) && status.value === "online";
  const head = (control?: ComponentChildren) => (
    <div class="row-head">
      <span class="row-name">{device.label}</span>
      <span class="value">{text}</span>
      {control}
    </div>
  );

  let body: ComponentChildren = head();

  if (device.kind === "light" && entity) {
    const light = lightControl(entity);
    body = (
      <>
        {head(
          <Toggle
            on={light.on}
            label={device.label}
            disabled={!usable}
            onChange={(on) => void call(on ? "light.turn_on" : "light.turn_off", device.id)}
          />,
        )}
        {light.on && light.dimmable && (
          <Slider
            label="Brightness"
            kind="brightness"
            min={1}
            max={100}
            value={light.brightness}
            disabled={!usable}
            describe={(value) => `${value}%`}
            onChange={(value) => void call("light.turn_on", device.id, { brightness_pct: value })}
          />
        )}
        {light.on && light.tunable && (
          <Slider
            label="Warmth"
            kind="warmth"
            min={light.minKelvin}
            max={light.maxKelvin}
            step={100}
            value={light.kelvin}
            disabled={!usable}
            describe={(value) => `${value}K`}
            onChange={(value) => void call("light.turn_on", device.id, { color_temp_kelvin: value })}
          />
        )}
      </>
    );
  }

  if (device.kind === "cover" && entity) {
    const cover = coverControl(entity);
    body = (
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
            kind="position"
            min={0}
            max={100}
            step={5}
            value={cover.position ?? (cover.closed ? 0 : 100)}
            disabled={!usable}
            describe={(value) => (value === 0 ? "Closed" : `${value}% open`)}
            onChange={(value) => void call("cover.set_cover_position", device.id, { position: value })}
          />
        )}
      </>
    );
  }

  if (device.kind === "climate" && entity) {
    const climate = climateControl(entity);
    body = (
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
            onChange={(value) => void call("climate.set_temperature", device.id, { temperature: value })}
          />
        </div>
      </>
    );
  }

  if (device.kind === "plug" && entity) {
    body = head(
      <Toggle
        on={entity.state === "on"}
        label={device.label}
        disabled={!usable}
        onChange={(on) => void call(on ? "switch.turn_on" : "switch.turn_off", device.id)}
      />,
    );
  }

  return (
    <li data-entity={device.id} data-tone={tone}>
      {body}
    </li>
  );
}

/** "All off" for a room's lights, "Close all" for its curtains: only when there are several. */
function groupAction(kinds: Kind[], devices: Device[], states: HassEntities) {
  const ids = devices.filter((device) => canControl(states[device.id])).map((device) => device.id);
  if (ids.length < 2) return null;
  const disabled = status.value !== "online";
  if (kinds.includes("light")) {
    const anyOn = ids.some((id) => states[id]?.state === "on");
    return (
      <Action disabled={disabled} onClick={() => void call(anyOn ? "light.turn_off" : "light.turn_on", ids)}>
        {anyOn ? "All off" : "All on"}
      </Action>
    );
  }
  if (kinds.includes("cover")) {
    const anyOpen = ids.some((id) => states[id]?.state !== "closed");
    return (
      <Action disabled={disabled} onClick={() => void call(anyOpen ? "cover.close_cover" : "cover.open_cover", ids)}>
        {anyOpen ? "Close all" : "Open all"}
      </Action>
    );
  }
  return null;
}

export function RoomSheet({ room, onClose }: { room: Room; onClose: () => void }) {
  const states = entities.value;
  const sheet = useRef<HTMLElement>(null);

  useEffect(() => {
    sheet.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <section
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={room.name}
        tabIndex={-1}
        ref={sheet}
        onClick={(event) => event.stopPropagation()}
      >
        <header class="sheet-header">
          <h2>{room.name}</h2>
          <button class="quiet-button" type="button" onClick={onClose}>
            Close
          </button>
        </header>
        {GROUPS.map(([title, kinds]) => {
          const devices = room.devices.filter((device) => kinds.includes(device.kind));
          if (!devices.length) return null;
          return (
            <div class="sheet-group" key={title}>
              <div class="sheet-group-head">
                <h3>{title}</h3>
                {groupAction(kinds, devices, states)}
              </div>
              <ul>
                {devices.map((device) => (
                  <Row key={device.id} device={device} />
                ))}
              </ul>
            </div>
          );
        })}
      </section>
    </div>
  );
}
