// One room: what is in it, what it is doing, and the controls for it.
// What each kind of device gets (its group, its controls) is in kinds.tsx.

import type { HassEntities } from "home-assistant-js-websocket";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { entities, now, status, usable } from "../hass";
import type { Device, Room } from "../home";
import { canControl, describeDevice } from "../model";
import { Action } from "./controls";
import { GROUPS, type Group, SHEET } from "./kinds";

function Row({ device }: { device: Device }) {
  const entity = entities.value[device.id];
  const power = device.power ? entities.value[device.power] : undefined;
  const { text, tone } = describeDevice(device, entity, now.value, power);
  const head = (control?: ComponentChildren) => (
    <div class="row-head">
      <span class="row-name">{device.label}</span>
      <span class="value">{text}</span>
      {control}
    </div>
  );
  const { Controls } = SHEET[device.kind];

  return (
    <li data-entity={device.id} data-tone={tone}>
      {Controls && entity ? <Controls device={device} entity={entity} usable={usable(entity)} head={head} /> : head()}
    </li>
  );
}

/** "All off" for a room's lights, "Close all" for its curtains: only when there are several. */
function GroupButton({ devices, states }: { devices: Device[]; states: HassEntities }) {
  // A group is one kind when it has an action (lights, curtains), so the first decides.
  const groupAction = devices[0] && SHEET[devices[0].kind].groupAction;
  const ids = devices.filter((device) => canControl(states[device.id])).map((device) => device.id);
  if (!groupAction || ids.length < 2) return null;
  const { label, run } = groupAction(ids, states);
  return (
    <Action disabled={status.value !== "online"} onClick={run}>
      {label}
    </Action>
  );
}

const inGroup = (room: Room, group: Group) => room.devices.filter((device) => SHEET[device.kind].group === group);

export function RoomSheet({ room, onClose }: { room: Room; onClose: () => void }) {
  const states = entities.value;
  const sheet = useRef<HTMLElement>(null);

  // A layout effect, not an effect: focus and Escape work from the moment the
  // sheet is on screen. An effect runs after the paint, and a key pressed in
  // that gap would be lost.
  useLayoutEffect(() => {
    sheet.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: tapping beside the sheet is a pointer shortcut; a keyboard has Escape and the Close button
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div class="sheet-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section class="sheet" role="dialog" aria-modal="true" aria-label={room.name} tabIndex={-1} ref={sheet}>
        <header class="sheet-header">
          <h2>{room.name}</h2>
          <button class="quiet-button" type="button" onClick={onClose}>
            Close
          </button>
        </header>
        {GROUPS.map((group) => {
          const devices = inGroup(room, group);
          if (!devices.length) return null;
          return (
            <div class="sheet-group" key={group}>
              <div class="sheet-group-head">
                <h3>{group}</h3>
                <GroupButton devices={devices} states={states} />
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
