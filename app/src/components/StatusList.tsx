// The home-level facts next to the plan: doors, the AC, the vacuum, the washer,
// alerts and presence. Which ones, and in what order, is `statusDevices` in
// home.ts.

import { entities, now } from "../hass";
import { statusDevices } from "../home";
import { describeDevice } from "../model";

export function StatusList() {
  const states = entities.value;
  return (
    <dl class="status-list">
      {statusDevices.map((device) => {
        const power = device.power ? states[device.power] : undefined;
        const { text, tone } = describeDevice(device, states[device.id], now.value, power);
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
