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

## Open questions (ask when relevant)

- Is the Mac mini Apple silicon or Intel? (Decides the HAOS image.)
- Exact Govee floor lamp model, and whether it and the T2 offer LAN control.
- Does the mamad have its own AC unit?
- TV model (for the "pause TV" step in the alert routine).

## Commands

All of these run against the local test bench, never the real hub.

- `make bench`: start the bench at http://localhost:8123 (login `bench` / `bench`).
- `make reload`: restart the bench after changing YAML.
- `make test`: everything CI runs (`make lint`, `make check`, `make smoke`).
- `make lint`: yamllint.
- `make check`: Home Assistant config check, for `ha-config/` alone and for the bench.
- `make smoke`: restart the bench, then check that every entity id in plan.md's
  naming convention exists and that the fake devices respond.
- `make press BUTTON=sofa PRESS=double`: simulate a button press.
- `make bench-down` / `make bench-reset`: stop the bench / stop it and wipe its state.

Not created yet: `make deploy` (milestone 5).

Bench notes: fake devices live in `bench/packages/bench_devices.yaml` and are
never deployed. Helpers named `*.bench_*` simulate sensors, doors, motion,
alerts, presence and the vacuum. The Home Assistant version is pinned in
`bench/docker-compose.yaml`.
