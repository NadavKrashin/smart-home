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

- `docs/plan.md`: the plan. Don't edit it to fit the code; if the code needs
  the plan to change, say so and suggest the change.
- `docs/development.md`: how the parts stay in step, the conventions, and
  recipes for adding a device, scene, routine or time. **Follow it before
  adding or changing any of those.**
- `docs/hub-setup.md`: the owner's manual steps for installing the hub.
- `ha-config/`: Home Assistant YAML, deployed to the hub. Logic lives in
  `packages/`, one file per concern: helpers, groups, scenes, lighting, buttons,
  presence, climate, alerts, laundry, balcony, vacuum (`homekit` is not built
  yet). Device pairing stays in the HA UI.
- `bench/`: the local test bench: Home Assistant in Docker with fake devices,
  and the smoke test (`benchctl.py`, `smoke.py`, `checks.py`). Never deployed.
- `supplies/`: household supplies (milestone 7): the decision engine, plain Python
  with no dependencies. `supplies/README.md` has the file format. Real receipts
  only in `supplies/private/` (git-ignored; the repo is public).
- `app/`: the PWA (TypeScript, Vite, Preact, `home-assistant-js-websocket`).
  Deployed to `/config/www/home/` and served at `/local/home/index.html`.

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
- One home for each fact (the table in `docs/development.md`): sets of devices
  in `groups.yaml`, messages through `script.notify_nadav`, app texts in
  `app/src/home.ts`, display logic in `app/src/model.ts`, and
  `call()` in `app/src/hass.ts` as the only way the app changes anything.
- Every scene and routine has a check in `bench/checks.py`; `make smoke` fails
  without one. `make test` must pass before a commit.

## Status

Milestones 1 (test bench), 2 (read-only dashboard), 3 (control: lights,
curtains, AC, plugs and scenes from the app) and 4 (routines as code, with the
Routines screen) are done. Next: 5 (deploy and iPad); the hub is not installed
yet (`docs/hub-setup.md`). "Talk to your home" is milestone 6, built after
deploy; don't fold it into earlier milestones. Of milestone 7 (household
supplies), step 1, the decision engine, is done; the next step needs the
owner's go-ahead. What waits for hardware is
listed at the end of `docs/development.md`.

## Open questions (ask when relevant)

- Exact Govee floor lamp model, and whether it and the T2 offer LAN control.
- Does the mamad have its own AC unit?
- TV model (for the "pause TV" step in the alert routine).
- Adaptive Lighting and `oref_alert` are HACS integrations: which versions to
  pin, and whether to keep their code in the repo or fetch it in CI. The bench
  and CI need Adaptive Lighting's code before it can be built.
- Buttons: ZHA (the plan) or Zigbee2MQTT? The routines expect `event.*_button`
  entities with `single` / `double` / `hold`; check what the real buttons
  report. Also the NFC tag id and the iPhone Sleep focus trigger for Good night.
- The iPhone's notify action name (exists once the Companion app is installed);
  `script.notify_nadav` needs it to reach the phone.
- Which iPad and iPadOS version? The app needs iPadOS 16.2 or later.
- Supplies: which supermarket is the first one to support (step 3)?
- Which room is the washing machine in, and where exactly are the doors? (The
  floor plan's door marks are guesses.)

## Commands

All of these run against the local test bench, never the real hub. `make help`
lists them.

- `make bench` / `make reload`: start the bench at http://localhost:8123
  (login `bench` / `bench`) / restart it after changing YAML.
- `make test`: everything CI runs (`lint`, `supplies-test`, `check`, `app-lint`,
  `app-test`, `smoke`, `e2e`).
- `make lint`: yamllint, ruff and shellcheck. `make app-lint`: Biome and tsc.
- `make supplies-test` / `make supplies-replay FILE=... GAP=7`: the supplies
  engine's tests / replay past grocery orders (no bench needed).
- `make check`: Home Assistant config check, for `ha-config/` alone and for the bench.
- `make smoke`: restart the bench, then check every planned entity, scene and
  routine. `make smoke K=corridor` runs matching checks; `make smoke-quick`
  skips the restart.
- `make press BUTTON=sofa PRESS=double`: simulate a button press.
- `make dev`: app dev server (hot reload) on http://localhost:5173, using the bench.
- `make app-build` / `make app-test`: build the app into `app/dist` / unit tests.
- `make e2e`: Playwright browser tests against the built app as the bench serves it
  (http://localhost:8123/local/home/index.html).
- `make bench-down` / `make bench-reset` / `make bench-logs`: stop the bench /
  stop it and wipe its state / follow its log.

Not created yet: `make deploy` (milestone 5). It must make sure a cached
`index.html` cannot point at deleted hashed assets (Home Assistant serves
`/local/` with a 31-day cache), and must never overwrite the hub's
`automations.yaml`, `scripts.yaml`, `scenes.yaml`, `.storage` or `secrets.yaml`.
