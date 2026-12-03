// What is in one room and what it is doing. Read-only for now; controls come
// with milestone 3.

import { useEffect, useRef } from "preact/hooks";
import { entities, now } from "../hass";
import type { Kind, Room } from "../home";
import { describe } from "../model";

const GROUPS: [string, Kind[]][] = [
  ["Lights", ["light"]],
  ["Curtains", ["cover"]],
  ["Climate", ["climate", "temperature"]],
  ["Sensors", ["door", "motion"]],
  ["Plugs", ["plug"]],
  ["Buttons", ["button"]],
];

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
              <h3>{title}</h3>
              <ul>
                {devices.map((device) => {
                  const { text, tone } = describe(device, states[device.id], now.value);
                  return (
                    <li key={device.id} data-entity={device.id} data-tone={tone}>
                      <span>{device.label}</span>
                      <span class="value">{text}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>
    </div>
  );
}
