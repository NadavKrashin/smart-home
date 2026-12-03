# home

Smart home for Nadav's apartment (NEXT TLV C2): Home Assistant config as code
plus a custom control app.

**Read `docs/plan.md` first.** It is the source of truth: devices,
integrations, scenes, automations, entity names, floor plan coordinates.
Section 5 is the build brief and its milestones.

## About the owner

- Software / cloud / DevOps engineer (Kubernetes, OpenShift, Go, Python,
  CI/CD). Explain code decisions briefly. No need to explain git, Docker,
  YAML or TypeScript basics.
- No hardware experience. When a step needs him to touch a device, router or
  the Mac mini, give exact, numbered steps.
- Prefers short answers, bottom line first.

## Layout

- `ha-config/`: Home Assistant YAML. Use `packages/` (one file per concern:
  helpers, scenes, lighting, presence, alerts, vacuum, homekit). Logic lives
  here; device pairing stays in the HA UI.
- `app/`: the PWA (TypeScript, Vite, Preact, `home-assistant-js-websocket`).
  Deployed to `/config/www/home/` and served at `/local/home/`.
- `docs/plan.md`: the plan. Don't edit it to fit the code; if the code needs
  the plan to change, say so and suggest the change.

## Rules

- Entity ids follow the naming convention in plan.md section 5,
  `<domain>.<room>_<thing>`. Never invent other names; if a new entity is
  needed, add it to the convention and say so.
- Build and test against the local test bench (Docker HA with demo/template
  entities), not the real hub. Anything that touches the real hub
  (`make deploy`, API calls to it) needs the owner's go-ahead in the session.
- Secrets (HA tokens, Tailscale keys, the hub's address if private) go in
  `.env` or `secrets.yaml`, both git-ignored. Never commit them.
- Lights stay warm white in every scene; no colour effects. The UI is calm,
  dark and matte, built around the floor plan, not a generic card dashboard.
- Prefer core HA integrations; HACS only where plan.md names it, with
  pinned versions.
- Ask before choosing anything the plan leaves open.
- Talk to your home (milestone 6): the Anthropic API key lives only in Home
  Assistant's config entry, never in the app, the repo or CI. Buttons, scenes
  and automations must never depend on the conversation agent. Never expose
  `sensor.oref_alert` or anything safety-related to Assist.

## Status

Milestones 1 (test bench), 2 (read-only dashboard), 3 (control: lights,
curtains, AC, plugs and scenes from the app) and 4 (routines as code, with the
Routines screen) are done. Next: 5 (deploy and iPad). Adaptive Lighting (HACS)
is not built yet: see the open questions. "Talk to your home" is milestone 6, built after deploy; don't fold it
into earlier milestones.

## Open questions (ask when relevant)

- Is the Mac mini Apple silicon or Intel? (Decides the HAOS image.)
- Exact Govee floor lamp model, and whether it and the T2 offer LAN control.
- Does the mamad have its own AC unit?
- TV model (for the "pause TV" step in the alert routine).
- Adaptive Lighting (living room, plan.md section 4) is a HACS integration. The
  bench and CI need its code at a pinned version; this session can only reach
  this repository on GitHub. Ask which version to pin and how to fetch it.
- The real buttons' `event_type` names (the routines expect single / double /
  hold), the NFC tag id and the iPhone Sleep focus trigger for Good night.
- The iPhone's notify action name (exists once the Companion app is installed);
  `script.notify_nadav` needs it to reach the phone.

## Commands

All of these run against the local test bench, never the real hub.

- `make bench`: start the bench at http://localhost:8123 (login `bench` / `bench`).
- `make reload`: restart the bench after changing YAML.
- `make test`: everything CI runs (`make lint`, `make check`, `make app-test`,
  `make smoke`, `make e2e`).
- `make lint`: yamllint.
- `make check`: Home Assistant config check, for `ha-config/` alone and for the bench.
- `make smoke`: restart the bench, then check that every entity id in plan.md's
  naming convention exists, that the fake devices respond and that every scene
  and routine does what the plan says.
- `make press BUTTON=sofa PRESS=double`: simulate a button press.
- `make dev`: app dev server (hot reload) on http://localhost:5173, using the bench.
- `make app-build` / `make app-test`: build the app into `app/dist` / run its unit tests.
- `make e2e`: Playwright browser tests against the built app as the bench serves it
  (http://localhost:8123/local/home/index.html).
- `make bench-down` / `make bench-reset`: stop the bench / stop it and wipe its state.

Not created yet: `make deploy` (milestone 5).

App notes:

- `app/src/home.ts` is the apartment model (rooms, rectangles, devices).
  `home.test.ts` fails if it differs from plan.md's naming convention (devices
  and scenes) or coordinate table, so change the plan first.
- `app/src/model.ts` holds all state-to-text/colour logic as pure functions;
  put new display logic there and unit test it.
- `app/src/hass.ts` `call(action, entityId, data)` is the only way the app
  changes anything. The UI is not optimistic: it shows what Home Assistant
  reports back. Controls are disabled while offline or unavailable.
- Scenes are scripts, `script.scene_<name>`, in `ha-config/packages/scenes.yaml`;
  the app starts them with `script.turn_on` and holds no scene logic. Levels the
  plan does not give are marked `chosen` there. `make smoke` runs every scene
  on the bench and checks the result.
- The arc lamp is a smart bulb (`light.living_arc_lamp`) on a smart plug
  (`switch.living_arc_plug`). Scenes that use the lamp switch the plug on first;
  nothing switches it off automatically. The bench's fake lamp is unavailable
  while the plug is off.
- Routines are automations in `ha-config/packages/` (lighting, buttons,
  presence, climate, alerts, laundry, balcony, vacuum). Entity ids come from the
  alias, so keep aliases. Each is listed in plan.md's naming convention and in
  `routineGroups` in `home.ts` (the Routines screen); `home.test.ts` keeps them
  equal. Time windows and "someone home" are binary sensors in `helpers.yaml`.
- Every clock time a routine uses is an `input_datetime` helper in
  `helpers.yaml`, changed on the Routines screen (`times` in `home.ts`, listed
  in plan.md; `home.test.ts` keeps them equal). `automation.home_default_times`
  sets the defaults once, on first start; after that the owner's choices stay.
  To change a default, edit it there and in `DEFAULT_TIMES` in `benchctl.py`.
- `make smoke` drives every routine. It can't fake time: it starts time-based
  routines with `automation.trigger` and overwrites the time-window sensors for
  the moment of the test (`force` / `unforce` in `benchctl.py`).
- Messages go through `script.notify_nadav` (helpers.yaml), never a notify
  action directly.
- Home Assistant does not serve a directory index: the app's URL is
  `/local/home/index.html`, not `/local/home/`.
- Home Assistant serves `/local/` files with a 31-day cache. `make deploy`
  (milestone 5) must make sure a cached `index.html` cannot point at deleted
  hashed assets.
- Door positions on the plan (`doorMarks` in `home.ts`) are guesses; plan.md has
  no door coordinates. The washing machine's room is also not in the plan.

Bench notes: fake devices live in `bench/packages/bench_devices.yaml` and are
never deployed. Helpers named `*.bench_*` simulate sensors, doors, motion,
alerts, presence and the vacuum. The Home Assistant version is pinned in
`bench/docker-compose.yaml`.
