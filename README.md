# home

Smart home for the apartment: Home Assistant configuration as code, plus a
custom control app. The plan, and the source of truth, is
[docs/plan.md](docs/plan.md).

| Path | What |
| --- | --- |
| `ha-config/` | Home Assistant YAML that gets deployed to the hub. Logic lives in `packages/`. |
| `bench/` | Local test bench: Home Assistant in Docker with fake devices. |
| `app/` | The control app: a PWA (TypeScript, Vite, Preact) served by Home Assistant itself. |
| `docs/plan.md` | The plan. |

## Test bench

A throwaway Home Assistant on your laptop. It has a fake version of every
device in the plan, with the exact entity ids from plan.md's naming convention,
so the app and the automations can be built and tested before hardware arrives.
It never talks to the real hub.

Needs Docker, Python 3, Node 22 and `make`. `make lint` also needs `yamllint`.

```sh
make bench        # start it: http://localhost:8123, login bench / bench
make reload       # restart it after changing YAML
make test         # everything CI runs
make bench-reset  # stop it and wipe its state
make help         # the rest
```

Simulating the real world:

- Lights, curtains, the AC and plugs remember the last command they were given.
- Doors, motion, room temperature, the Home Front alert, the vacuum's state and
  presence are driven by helpers named "Bench: ..." (entity ids `*.bench_*`).
  Flip them in the bench UI under Settings > Devices & services > Helpers.
- The washer's power and the weather: "Bench: washer power", "Bench: weather".
- Buttons: `make press BUTTON=sofa PRESS=double`
  (buttons: `sofa`, `nightstand`, `entrance`; presses: `single`, `double`, `hold`).

How it fits together: `bench/docker-compose.yaml` mounts `ha-config/packages`
(the real logic) and `bench/packages` (the fake devices) side by side into one
Home Assistant. The Home Assistant version is pinned in that compose file.

`make smoke` reads the expected entity ids straight out of the naming
convention in `docs/plan.md`, so a name added to the plan fails the test until
the bench has it. It then runs every scene and every routine and checks what
they did.

## The app

A calm, dark dashboard built around the floor plan. Sign in and see the
apartment live: rooms warm up when their lights are on; doors, motion, the AC,
the vacuum and Home Front alerts show as small marks.

Tap a room to change it: lights (on, brightness, warmth), curtains, the AC
(mode, temperature) and plugs. The nine scenes are a row of buttons on the Home
screen and large buttons, with what each one does, on the Scenes screen. The
Routines screen has the wake time, Guest and Holiday mode, every automation
as a switch with one line saying what it does, and the times the routines use
(work hours, night, watering reminder, holiday lights off), each under its
routines.

```sh
make dev          # dev server with hot reload on http://localhost:5173, using the bench
make app-build    # build into app/dist
make app-test     # unit tests
make e2e          # browser tests against the bench
```

The bench serves the built app exactly like the hub will, at
http://localhost:8123/local/home/index.html. Sign in with `bench` / `bench`.

How it works:

- No backend. The app logs in with Home Assistant's own login page (OAuth),
  reads live states over Home Assistant's WebSocket API and sends actions back
  the same way. It shows what Home Assistant reports, never a guess.
- A scene is a script on the hub (`ha-config/packages/scenes.yaml`). The app,
  Siri and the routines all start the same script, so a scene behaves the same
  wherever it is started. `make smoke` runs each one on the bench.
- `app/src/home.ts` describes the apartment: rooms, rectangles, devices. A unit
  test compares it with the naming convention and the coordinate table in
  `docs/plan.md`, so the two cannot drift apart.
- If the hub goes away the app says "Hub offline", keeps the last known state
  on screen, and reconnects by itself.

## CI

Every push runs yamllint, Home Assistant's config check (the hub config on its
own, then the bench config), the app's unit tests, the bench smoke test, and
the browser tests.
