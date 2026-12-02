# home

Smart home for the apartment: Home Assistant configuration as code, plus a
custom control app. The plan, and the source of truth, is
[docs/plan.md](docs/plan.md).

| Path | What |
| --- | --- |
| `ha-config/` | Home Assistant YAML that gets deployed to the hub. Logic lives in `packages/`. |
| `bench/` | Local test bench: Home Assistant in Docker with fake devices. |
| `app/` | The control app (not started yet, milestone 2). |
| `docs/plan.md` | The plan. |

## Test bench

A throwaway Home Assistant on your laptop. It has a fake version of every
device in the plan, with the exact entity ids from plan.md's naming convention,
so the app and the automations can be built and tested before hardware arrives.
It never talks to the real hub.

Needs Docker, Python 3 and `make`. `make lint` also needs `yamllint`.

```sh
make bench        # start it: http://localhost:8123, login bench / bench
make reload       # restart it after changing YAML
make test         # everything CI runs: lint, config check, smoke test
make bench-reset  # stop it and wipe its state
make help         # the rest
```

Simulating the real world:

- Lights, curtains, the AC and plugs remember the last command they were given.
- Doors, motion, room temperature, the Home Front alert, the vacuum's state and
  presence are driven by helpers named "Bench: ..." (entity ids `*.bench_*`).
  Flip them in the bench UI under Settings > Devices & services > Helpers.
- Buttons: `make press BUTTON=sofa PRESS=double`
  (buttons: `sofa`, `nightstand`, `entrance`; presses: `single`, `double`, `hold`).

How it fits together: `bench/docker-compose.yaml` mounts `ha-config/packages`
(the real logic) and `bench/packages` (the fake devices) side by side into one
Home Assistant. The Home Assistant version is pinned in that compose file.

`make smoke` reads the expected entity ids straight out of the naming
convention in `docs/plan.md`, so a name added to the plan fails the test until
the bench has it.

## CI

Every push runs yamllint, Home Assistant's config check (the hub config on its
own, then the bench config), and the bench smoke test.
