// The home-level facts next to the plan: doors, AC, vacuum, alerts, presence.

import { entities, now } from "../hass";
import { allDevices, type Device } from "../home";
import { describe } from "../model";

const SHOWN = [
  "binary_sensor.front_door",
  "binary_sensor.balcony_door",
  "climate.living_ac",
  "vacuum.roborock",
  "switch.laundry_washer",
  "sensor.oref_alert",
  "person.nadav",
];

const devices = SHOWN.map((id) => allDevices.find((device) => device.id === id)).filter(
  (device): device is Device => device !== undefined,
);

export function StatusList() {
  const states = entities.value;
  return (
    <dl class="status-list">
      {devices.map((device) => {
        const power = device.power ? states[device.power] : undefined;
        const { text, tone } = describe(device, states[device.id], now.value, power);
        return (
          <div class="status-row" key={device.id} data-entity={device.id} data-tone={tone}>
            <dt>{device.label}</dt>
            <dd>{text}</dd>
          </div>
        );
      })}
    </dl>
  );
}
