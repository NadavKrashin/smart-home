// The Routines screen: the wake time, the Guest and Holiday switches, and
// every automation as a switch with one line saying what it does.

import { useEffect, useState } from "preact/hooks";
import { call, entities, now, status } from "../hass";
import { GUEST_MODE, HOLIDAY_MODE, type Routine, routineGroups, type TimeSetting, times, WAKE_TIME } from "../home";
import { canControl, lastRan, timeValue } from "../model";
import { Toggle } from "./controls";

const online = () => status.value === "online";

function TimeRow({ setting }: { setting: TimeSetting }) {
  const entity = entities.value[setting.id];
  const actual = timeValue(entity?.state);
  // While the picker is open the user's choice wins; Home Assistant's value
  // comes back once it has been saved.
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [actual]);

  const save = (value: string) => {
    if (!value || value === actual) return;
    setDraft(value);
    void call("input_datetime.set_datetime", setting.id, { time: `${value}:00` }).then((ok) => {
      if (!ok) setDraft(null);
    });
  };

  const inputId = setting.id.replace(".", "-");
  return (
    <li class="routine" data-entity={setting.id}>
      <label class="routine-text" for={inputId}>
        <span class="routine-name">{setting.name}</span>
        <span class="routine-does">{setting.does}</span>
      </label>
      <input
        id={inputId}
        class="time-input"
        type="time"
        step={60}
        value={draft ?? actual ?? ""}
        disabled={!online() || !canControl(entity)}
        onChange={(event) => save(event.currentTarget.value)}
      />
    </li>
  );
}

function Switch({ id, name, does }: { id: string; name: string; does: string }) {
  const entity = entities.value[id];
  const on = entity?.state === "on";
  return (
    <li class="routine" data-entity={id} data-on={on}>
      <div class="routine-text">
        <span class="routine-name">{name}</span>
        <span class="routine-does">{does}</span>
      </div>
      <Toggle
        on={on}
        label={name}
        disabled={!online() || !canControl(entity)}
        onChange={(value) => void call(value ? "input_boolean.turn_on" : "input_boolean.turn_off", id)}
      />
    </li>
  );
}

function RoutineRow({ routine }: { routine: Routine }) {
  const entity = entities.value[routine.id];
  const on = entity?.state === "on";
  const missing = !canControl(entity);

  const change = (value: boolean) => {
    if (!value && routine.safety) {
      const sure = window.confirm(`Turn off "${routine.name}"? It is a safety routine.`);
      if (!sure) return;
    }
    void call(value ? "automation.turn_on" : "automation.turn_off", routine.id);
  };

  return (
    <li class="routine" data-entity={routine.id} data-on={on} data-gone={missing}>
      <div class="routine-text">
        <span class="routine-name">{routine.name}</span>
        <span class="routine-does">{routine.does}</span>
        <span class="routine-last">{missing ? "Not set up" : lastRan(entity, now.value)}</span>
      </div>
      <Toggle on={on} label={routine.name} disabled={!online() || missing} onChange={change} />
    </li>
  );
}

export function Routines() {
  return (
    <main class="routines-screen">
      <section class="routine-group" aria-label="Settings">
        <ul>
          <TimeRow setting={times.find((time) => time.id === WAKE_TIME)!} />
          <Switch id={GUEST_MODE} name="Guest mode" does="Someone else is home: Away does nothing and the vacuum waits" />
          <Switch id={HOLIDAY_MODE} name="Holiday mode" does="Away for days: lamps come on in the evenings" />
        </ul>
      </section>
      {routineGroups.map((group) => (
        <section class="routine-group" key={group.place} aria-label={group.place}>
          <h2>{group.place}</h2>
          <ul>
            {group.routines.map((routine) => (
              <RoutineRow key={routine.id} routine={routine} />
            ))}
            {group.times?.map((setting) => (
              <TimeRow key={setting.id} setting={setting} />
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
