// The Routines screen: the wake time and the mode switches on top, then every
// routine as a switch with one line saying what it does, grouped by place, with
// the times those routines use under them. What is listed is in home.ts.

import { call, entities, now, setOn, usable } from "../hass";
import { type Mode, modes, type Routine, routineGroups, type TimeSetting, wakeTime } from "../home";
import { lastRan, timeValue } from "../model";
import { Toggle, useDraft } from "./controls";

/**
 * A time is saved once the picker has been still for a moment, not on every
 * step of a scroll wheel.
 */
const TIME_DRAFT = { wait: 600, leading: false } as const;

function TimeRow({ setting }: { setting: TimeSetting }) {
  const entity = entities.value[setting.id];
  const actual = timeValue(entity?.state);
  const [shown, set] = useDraft<string>(
    actual,
    (value) => call("input_datetime.set_datetime", setting.id, { time: `${value}:00` }),
    TIME_DRAFT,
  );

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
        value={shown ?? ""}
        disabled={!usable(entity)}
        onChange={(event) => {
          // An emptied picker is not a time.
          const value = event.currentTarget.value;
          if (value) set(value);
        }}
      />
    </li>
  );
}

function ModeRow({ mode }: { mode: Mode }) {
  const entity = entities.value[mode.id];
  const on = entity?.state === "on";
  return (
    <li class="routine" data-entity={mode.id} data-on={on}>
      <div class="routine-text">
        <span class="routine-name">{mode.name}</span>
        <span class="routine-does">{mode.does}</span>
      </div>
      <Toggle on={on} label={mode.name} disabled={!usable(entity)} onChange={(value) => void setOn(mode.id, value)} />
    </li>
  );
}

function RoutineRow({ routine }: { routine: Routine }) {
  const entity = entities.value[routine.id];
  const on = entity?.state === "on";
  const canSwitch = usable(entity);

  const change = (value: boolean) => {
    if (!value && routine.safety) {
      const sure = window.confirm(`Turn off "${routine.name}"? It is a safety routine.`);
      if (!sure) return;
    }
    void setOn(routine.id, value);
  };

  return (
    <li class="routine" data-entity={routine.id} data-on={on}>
      <div class="routine-text">
        <span class="routine-name">{routine.name}</span>
        <span class="routine-does">{routine.does}</span>
        <span class="routine-last">{entity ? lastRan(entity, now.value) : "Not set up"}</span>
      </div>
      <Toggle on={on} label={routine.name} disabled={!canSwitch} onChange={change} />
    </li>
  );
}

export function Routines() {
  return (
    <main class="routines-screen">
      <section class="routine-group" aria-label="Settings">
        <ul>
          <TimeRow setting={wakeTime} />
          {modes.map((mode) => (
            <ModeRow key={mode.id} mode={mode} />
          ))}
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
