# Development guide

How the repo fits together, the conventions, and step-by-step recipes for the
changes that come up most. What the home should do is in [plan.md](plan.md);
this file is about how to change the code without missing a place.

## How the parts stay in step

`docs/plan.md` is the source of truth. Two tests read it, so a change starts
there and the tests then say what is missing:

- `make smoke` reads the entity ids in plan.md's naming convention. It fails if
  the bench lacks one, if a light is missing from `group.home_lights`, or if a
  scene or routine has no check.
- `make app-test` (`app/src/home.test.ts`) compares `app/src/home.ts` with the
  naming convention and the floor-plan table: devices, scenes, routines, times.

Each fact has one home:

| Fact | Where it lives |
| --- | --- |
| What a scene does | `ha-config/packages/scenes.yaml` (`script.scene_<name>`) |
| What starts something (time, button, motion) | a routine in `ha-config/packages/<concern>.yaml` |
| Sets of devices (all lights, living lamps, curtains) | `ha-config/packages/groups.yaml` |
| Time windows, "someone home", the times, modes | `ha-config/packages/helpers.yaml` |
| How a message reaches the phone | `script.notify_nadav` in `helpers.yaml` |
| Rooms, devices, and every name and line of text the app shows | `app/src/home.ts` |
| How a state becomes text or colour | `app/src/model.ts` (pure, unit tested) |
| How each kind of device is controlled | `app/src/components/kinds.tsx` |
| Talking to Home Assistant | `app/src/hass.ts` (`call` is the only way to change anything) |
| What to buy, and why | `supplies/` ([README](../supplies/README.md)); its numbers are `Settings` in `model.py` |
| Fake devices | `bench/packages/bench_devices.yaml` (never deployed) |

## Conventions

- **Entity ids** follow plan.md's naming convention. A new id goes into the
  plan first.
- **Routines** are automations. The entity id comes from the alias (`Living
  sunset` becomes `automation.living_sunset`), so `id:` and alias must agree.
- **`# chosen:`** marks a value the plan does not give (a brightness, a delay).
  Change it where it is marked; the smoke check for that scene or routine
  states the same value.
- **Lights** are warm white only: brightness and colour temperature.
- **Groups, not lists.** A scene or routine names a group from `groups.yaml`.
  "All lights" is `group.home_lights`, never `all`.
- **Messages** go through `script.notify_nadav`.
- **Clock times** are `input_datetime` helpers, changed on the Routines screen.
  `automation.home_default_times` sets the defaults once, on a fresh install.
- **The alert sensor** (`sensor.oref_alert`) and anything safety-related is
  never exposed to Assist, and nothing depends on the conversation agent.
- **The app is not optimistic.** It shows what Home Assistant reports. The one
  exception is a slider, stepper or time picker while you are changing it
  (`draft.ts`); it snaps back if the hub disagrees or the call fails.
- **App texts** (names, one-line descriptions) live in `home.ts`, not in
  components. Run `npm run format` in `app/` before committing.

## Tests

| Command | What it proves |
| --- | --- |
| `make lint` | YAML (yamllint), Python (ruff) and shell (shellcheck) |
| `make supplies-test` | The supplies list: buy, check or skip, and that a delivery counts once in any order of events |
| `make check` | Home Assistant accepts the hub config on its own, and the bench config |
| `make app-lint` | Biome and the TypeScript compiler |
| `make app-test` | Display logic, connection handling, drafts, and that the app matches plan.md |
| `make smoke` | On the bench: every planned entity exists, every scene and routine does what the plan says |
| `make e2e` | In a browser: the built app, served by the bench, changes real (fake) devices |

`make smoke K=corridor` runs the matching checks only; `make smoke-quick` skips
the restart. A check is one function in `bench/checks.py`; `bench/smoke.py`
explains how to write one.

What no test covers: real waiting times (a routine that waits is started by
hand, and its wait is skipped), sunrise and sunset themselves, behaviour across
a Home Assistant restart, and real hardware.

## Recipes

Run `make test` at the end of each. After removing or renaming an entity, run
`make bench-reset` first: a bench that has already started remembers old ids.
On the hub, rename the entity in the Home Assistant UI as well.

### Add a device (example: a light)

1. `docs/plan.md`: the naming convention, the device table, and the scene table
   if a scene should use it.
2. `bench/packages/bench_devices.yaml`: a fake with the same id. A sensor also
   needs a `bench_*` helper to drive it.
3. `ha-config/packages/groups.yaml`: `home_lights`, and a smaller group if it
   belongs to one. Scenes that act on a group now include it.
4. `app/src/home.ts`: one line in its room. A device with no room goes in
   `homeDevices`, and in `statusDevices` if the Home screen should list it.
5. On the hub: pair it and give it the planned entity id.

A new *kind* of device (a fan, a lock) also needs: `Kind` and `KIND_DOMAIN` in
`home.ts`, a case in `describeDevice` (`model.ts`) and an entry in `SHEET`
(`kinds.tsx`). The compiler points at each one.

### Add a scene

1. `docs/plan.md`: the scene table and `script.scene_<name>` in the entity list.
2. `scenes.yaml`: the script, with alias, icon, description and `mode:
   restart`. If it sets lights, start with `*stop_timed_scenes`. If it waits
   (a fade, a timer), add it to `group.home_timed_scenes`.
3. `app/src/home.ts`: one entry in `scenes`.
4. `bench/checks.py`: a check registered for the script.

What starts the scene is a separate routine.

### Add a routine

1. `docs/plan.md`: the behaviour in section 4, and `automation.<room>_<what>` in
   the entity list.
2. `ha-config/packages/<concern>.yaml`: the automation (`id`, a matching alias,
   a description). Read time windows and presence from the sensors in
   `helpers.yaml`. A new file is picked up automatically.
3. `app/src/home.ts`: one entry in `routineGroups` (`safety: true` if switching
   it off should ask first).
4. `bench/checks.py`: a check registered for the automation.

### Add a time the routines use

1. `docs/plan.md`: the Times list and the defaults in section 4.
2. `helpers.yaml`: the `input_datetime` (no `initial:`) and a line in
   `home_default_times`.
3. Use it: `trigger: time` with `at: input_datetime.<name>`, or a template.
4. `app/src/home.ts`: `times` of its routine group.
5. `bench/checks.py`: `DEFAULT_TIMES`.

A hub that has already started does not get the default: the new time shows
00:00 until it is set once in the app.

### Change a default time

`home_default_times` in `helpers.yaml`, `DEFAULT_TIMES` in `bench/checks.py`,
and plan.md. This only affects a fresh install; on the running hub, change the
time in the app.

## Things that bite

- Home Assistant serves `/local/` with a 31-day cache and no directory index.
  The app's address is `/local/home/index.html`.
- `automations.yaml`, `scripts.yaml` and `scenes.yaml` belong to the Home
  Assistant UI on the hub. They are not in git; the bench creates empty ones.
- The bench's Home Assistant version is pinned in `bench/docker-compose.yaml`.
  Keep it equal to the hub's, and update both on purpose.
- `bench/packages/` files must keep the `bench_` prefix: packages are keyed by
  file name, so a `bench/packages/helpers.yaml` would replace the real one.
- `VITE_HASS_URL` points `make dev` at another Home Assistant (default: the
  bench at `http://localhost:8123`).

## Waiting for hardware

Built against fakes, to finish when the device is there:

- Phone messages: `script.notify_nadav` only writes to Home Assistant's own
  notification panel until the Companion app gives the phone a notify action.
- HomePod announcements and pausing the TV (alert, laundry).
- Button press names (`single` / `double` / `hold` are assumed), the NFC tag
  and the iPhone Sleep focus trigger for Good night.
- Adaptive Lighting and the HomeKit Bridge package.
- `binary_sensor.entrance_motion` exists but no routine uses it yet.
- Door positions on the floor plan (`doorMarks` in `home.ts`) are guesses, and
  the plan does not say which room the washing machine is in.
