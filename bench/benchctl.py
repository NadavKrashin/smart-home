#!/usr/bin/env python3
"""Drive the local test bench over Home Assistant's HTTP API.

    benchctl.py setup   wait for the bench, create the bench user on first run
    benchctl.py smoke   check every entity in docs/plan.md exists and responds
    benchctl.py press BUTTON PRESS   simulate a button press (sofa single, ...)

Standard library only, so it runs anywhere Python 3 does (laptop and CI).
Only ever talks to the bench: the URL is fixed to localhost on purpose.
"""

import datetime
import json
import pathlib
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zoneinfo

URL = "http://127.0.0.1:8123"
CLIENT_ID = URL + "/"
USERNAME = "bench"
PASSWORD = "bench"  # throwaway instance, bound to localhost
PLAN = pathlib.Path(__file__).resolve().parent.parent / "docs" / "plan.md"

# Never route localhost through a proxy.
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http(method, path, body=None, token=None, form=False):
    """Return (status, parsed JSON or None)."""
    headers = {}
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
        else:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(URL + path, data=data, headers=headers, method=method)
    try:
        with _opener.open(req, timeout=30) as resp:
            status, raw = resp.status, resp.read()
    except urllib.error.HTTPError as err:
        status, raw = err.code, err.read()
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, None


def wait_for_http(timeout=180):
    """Wait for the web server; return True if the bench user already exists."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            status, steps = http("GET", "/api/onboarding")
            if status == 200:
                return next(s["done"] for s in steps if s["step"] == "user")
            if status == 404:
                # Home Assistant drops the onboarding API once onboarding is done.
                return True
        except OSError:
            pass
        time.sleep(2)
    sys.exit(f"Bench did not answer on {URL} within {timeout}s. Is `make bench` running?")


def token_from_code(code):
    status, tokens = http(
        "POST",
        "/auth/token",
        {"grant_type": "authorization_code", "code": code, "client_id": CLIENT_ID},
        form=True,
    )
    if status != 200:
        sys.exit(f"Token exchange failed ({status}): {tokens}")
    return tokens["access_token"]


def onboard():
    """First run: create the bench user and finish onboarding."""
    status, result = http(
        "POST",
        "/api/onboarding/users",
        {
            "client_id": CLIENT_ID,
            "name": "Bench Admin",
            "username": USERNAME,
            "password": PASSWORD,
            "language": "en",
        },
    )
    if status != 200:
        sys.exit(f"Creating the bench user failed ({status}): {result}")
    token = token_from_code(result["auth_code"])
    for step, body in (
        ("core_config", {}),
        ("analytics", {}),
        ("integration", {"client_id": CLIENT_ID, "redirect_uri": CLIENT_ID}),
    ):
        status, result = http("POST", f"/api/onboarding/{step}", body, token=token)
        if status != 200:
            sys.exit(f"Onboarding step {step} failed ({status}): {result}")
    return token


def login():
    """Later runs: log in as the bench user."""
    status, flow = http(
        "POST",
        "/auth/login_flow",
        {"client_id": CLIENT_ID, "handler": ["homeassistant", None], "redirect_uri": CLIENT_ID},
    )
    if status != 200:
        sys.exit(f"Could not start login ({status}): {flow}")
    status, result = http(
        "POST",
        f"/auth/login_flow/{flow['flow_id']}",
        {"client_id": CLIENT_ID, "username": USERNAME, "password": PASSWORD},
    )
    if status != 200 or result.get("type") != "create_entry":
        sys.exit(f"Login as {USERNAME} failed ({status}): {result}")
    return token_from_code(result["result"])


def connect():
    """Wait for the bench, onboard if needed, return an access token."""
    token = login() if wait_for_http() else onboard()
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        status, config = http("GET", "/api/config", token=token)
        if status == 200 and config.get("state") == "RUNNING":
            return token
        time.sleep(1)
    sys.exit("Bench is up but Home Assistant never reached the RUNNING state.")


def expected_entities():
    """Entity ids from the 'Naming convention' section of docs/plan.md."""
    text = PLAN.read_text(encoding="utf-8")
    section = re.search(r"^### Naming convention\n(.*?)(?=^#{1,3} )", text, re.S | re.M)
    if not section:
        sys.exit(f"No 'Naming convention' section found in {PLAN}")
    ids = re.findall(r"`([a-z_]+\.[a-z0-9_]+)`", section.group(1))
    if not ids:
        sys.exit(f"No entity ids found in the naming convention in {PLAN}")
    return sorted(set(ids))


class Bench:
    def __init__(self, token):
        self.token = token

    def state(self, entity_id):
        status, state = http("GET", f"/api/states/{entity_id}", token=self.token)
        return state if status == 200 else None

    def call(self, service, entity_id, **data):
        domain, name = service.split(".")
        status, result = http(
            "POST",
            f"/api/services/{domain}/{name}",
            {"entity_id": entity_id, **data},
            token=self.token,
        )
        if status != 200:
            raise RuntimeError(f"{service} on {entity_id} failed ({status}): {result}")

    def set_state(self, entity_id, state, attributes=None):
        """Overwrite a state in the state machine (until the entity next updates)."""
        body = {"state": state}
        if attributes is not None:
            body["attributes"] = attributes
        status, result = http("POST", f"/api/states/{entity_id}", body, token=self.token)
        if status not in (200, 201):
            raise RuntimeError(f"Setting {entity_id} failed ({status}): {result}")

    def fire(self, event_type, **data):
        status, result = http("POST", f"/api/events/{event_type}", data, token=self.token)
        if status != 200:
            raise RuntimeError(f"Firing {event_type} failed ({status}): {result}")

    def wait(self, entity_id, check, timeout=10):
        """Poll until check(state) is true; return the last state seen."""
        deadline = time.monotonic() + timeout
        state = None
        while time.monotonic() < deadline:
            state = self.state(entity_id)
            if state and check(state):
                return state, True
            time.sleep(0.2)
        return state, False


def smoke(bench):
    failures = []

    def expect(label, entity_id, check):
        state, ok = bench.wait(entity_id, check)
        print(f"  {'ok  ' if ok else 'FAIL'} {label}")
        if not ok:
            shown = state and {"state": state["state"], **state["attributes"]}
            failures.append(f"{label}: {entity_id} is {shown}")

    expected = expected_entities()
    print(f"Entities from docs/plan.md ({len(expected)}):")
    for entity_id in expected:
        state = bench.state(entity_id)
        if state is None:
            print(f"  FAIL {entity_id} (missing)")
            failures.append(f"{entity_id} does not exist")
        elif state["state"] == "unavailable":
            print(f"  FAIL {entity_id} (unavailable)")
            failures.append(f"{entity_id} is unavailable")
        else:
            print(f"  ok   {entity_id}")

    print("Round trips:")
    bench.call("light.turn_on", "light.dining_pendant", brightness_pct=40, color_temp_kelvin=2700)
    expect(
        "light: on at 40%, 2700K",
        "light.dining_pendant",
        lambda s: s["state"] == "on"
        and s["attributes"].get("brightness") == 102
        and s["attributes"].get("color_temp_kelvin") == 2700,
    )
    bench.call("light.turn_off", "light.dining_pendant")
    expect("light: off", "light.dining_pendant", lambda s: s["state"] == "off")

    bench.call("cover.close_cover", "cover.living_curtain_left")
    expect("curtain: close", "cover.living_curtain_left", lambda s: s["state"] == "closed")
    bench.call("cover.open_cover", "cover.living_curtain_left")
    expect("curtain: open", "cover.living_curtain_left", lambda s: s["state"] == "open")

    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    bench.call("climate.set_temperature", "climate.living_ac", temperature=24)
    expect(
        "AC: cool to 24",
        "climate.living_ac",
        lambda s: s["state"] == "cool" and s["attributes"].get("temperature") == 24,
    )
    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
    expect("AC: off", "climate.living_ac", lambda s: s["state"] == "off")

    bench.call("switch.turn_on", "switch.office_desk")
    expect("plug: on", "switch.office_desk", lambda s: s["state"] == "on")
    bench.call("switch.turn_off", "switch.office_desk")
    expect("plug: off", "switch.office_desk", lambda s: s["state"] == "off")

    bench.call("input_boolean.turn_on", "input_boolean.bench_balcony_door")
    expect("door: open", "binary_sensor.balcony_door", lambda s: s["state"] == "on")
    bench.call("input_boolean.turn_off", "input_boolean.bench_balcony_door")
    expect("door: closed", "binary_sensor.balcony_door", lambda s: s["state"] == "off")

    bench.call("input_boolean.turn_on", "input_boolean.bench_office_motion")
    expect("motion: detected", "binary_sensor.office_motion", lambda s: s["state"] == "on")
    bench.call("input_boolean.turn_off", "input_boolean.bench_office_motion")
    expect("motion: clear", "binary_sensor.office_motion", lambda s: s["state"] == "off")

    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=28.5)
    expect("temperature: 28.5", "sensor.living_temperature", lambda s: s["state"] == "28.5")
    expect(
        "AC: reads room temperature",
        "climate.living_ac",
        lambda s: s["attributes"].get("current_temperature") == 28.5,
    )
    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=24)

    bench.call("input_select.select_option", "input_select.bench_oref_alert", option="alert")
    expect("alert: alert", "sensor.oref_alert", lambda s: s["state"] == "alert")
    bench.call("input_select.select_option", "input_select.bench_oref_alert", option="ok")
    expect("alert: ok", "sensor.oref_alert", lambda s: s["state"] == "ok")

    before = (bench.state("event.sofa_button") or {}).get("state")
    bench.fire("bench_button_press", button="sofa", press="double")
    expect(
        "button: sofa double press",
        "event.sofa_button",
        lambda s: s["state"] != before and s["attributes"].get("event_type") == "double",
    )

    bench.call("vacuum.start", "vacuum.roborock")
    expect("vacuum: cleaning", "vacuum.roborock", lambda s: s["state"] == "cleaning")
    bench.call("vacuum.return_to_base", "vacuum.roborock")
    expect("vacuum: returning", "vacuum.roborock", lambda s: s["state"] == "returning")
    expect("vacuum: docked", "vacuum.roborock", lambda s: s["state"] == "docked")

    bench.call("input_boolean.turn_off", "input_boolean.bench_nadav_home")
    expect("presence: away", "person.nadav", lambda s: s["state"] == "not_home")
    bench.call("input_boolean.turn_on", "input_boolean.bench_nadav_home")
    expect("presence: home", "person.nadav", lambda s: s["state"] == "home")

    smoke_scenes(bench, expect)
    smoke_routines(bench, expect)

    if failures:
        print(f"\n{len(failures)} failure(s):")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print("\nBench OK.")
    return 0


ALL_LIGHTS = [
    "light.living_arc_lamp",
    "light.living_mushroom_lamp",
    "light.living_tv_backlight",
    "light.govee_floor_lamp",
    "light.dining_pendant",
    "light.corridor_ceiling",
    "light.entrance_ceiling",
    "light.master_bedside_left",
    "light.master_bedside_right",
    "light.office_ceiling",
    "light.guest_ceiling",
]
CURTAINS = ["cover.living_curtain_left", "cover.living_curtain_right", "cover.master_curtain"]


def off(state):
    return state["state"] == "off"


def lit(pct, kelvin=2700):
    def check(state):
        brightness = state["attributes"].get("brightness") or 0
        return (
            state["state"] == "on"
            and round(brightness / 255 * 100) == pct
            and state["attributes"].get("color_temp_kelvin") == kelvin
        )

    return check


def reset(bench):
    """Everything back to rest: lights off, curtains open, AC off, nobody away."""
    bench.call("script.turn_off", [f"script.scene_{name}" for name in SCENES])
    bench.call("light.turn_off", ALL_LIGHTS)
    bench.call("cover.open_cover", CURTAINS)
    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
    bench.call("switch.turn_off", "switch.office_desk")
    bench.call("switch.turn_on", "switch.living_arc_plug")
    bench.call("input_boolean.turn_off", "input_boolean.guest_mode")
    bench.call("input_boolean.turn_on", "input_boolean.bench_nadav_home")
    for name in ("front_door", "balcony_door", "corridor_motion", "entrance_motion", "office_motion"):
        bench.call("input_boolean.turn_off", f"input_boolean.bench_{name}")
    bench.wait("person.nadav", lambda s: s["state"] == "home")


def last_run(bench, entity_id):
    return (bench.state(entity_id) or {"attributes": {}})["attributes"].get("last_triggered")


# The times the app can change, with the defaults home_default_times sets
# once (ha-config/packages/helpers.yaml).
DEFAULT_TIMES = {
    "input_datetime.wake_time": "07:00:00",
    "input_datetime.office_work_start": "09:00:00",
    "input_datetime.office_work_end": "18:00:00",
    "input_datetime.home_night_start": "23:00:00",
    "input_datetime.balcony_watering_time": "18:00:00",
    "input_datetime.home_holiday_lights_off": "22:30:00",
}

SCENES = ["morning", "evening", "dinner", "movie", "focus", "good_night", "away", "welcome"]


def smoke_scenes(bench, expect):
    """Run every scene script (ha-config/packages/scenes.yaml) and check what it did."""

    def run(scene, **variables):
        """Start a scene and wait until its script has finished."""
        entity_id = f"script.scene_{scene}"
        before = last_run(bench, entity_id)
        bench.call("script.turn_on", entity_id, variables=variables)
        state, ok = bench.wait(
            entity_id, lambda s: s["state"] == "off" and s["attributes"].get("last_triggered") != before, timeout=20
        )
        if not ok:
            raise RuntimeError(f"{entity_id} did not finish: {state}")

    print("Scenes:")
    reset(bench)

    # The arc lamp is a bulb on a plug. Plug off: no bulb, until a scene needs it.
    bench.call("switch.turn_off", "switch.living_arc_plug")
    expect("arc lamp: unreachable while its plug is off", "light.living_arc_lamp", lambda s: s["state"] == "unavailable")

    run("dinner")
    expect("Dinner: switches the arc lamp's plug on", "switch.living_arc_plug", lambda s: s["state"] == "on")
    expect("Dinner: arc lamp 30%", "light.living_arc_lamp", lit(30))
    expect("Dinner: pendant 40%", "light.dining_pendant", lit(40))
    expect("Dinner: living lamps 30%", "light.living_mushroom_lamp", lit(30))
    expect("Dinner: TV light off", "light.living_tv_backlight", off)

    run("movie")
    expect("Movie: curtains closed", "cover.living_curtain_right", lambda s: s["state"] == "closed")
    expect("Movie: arc lamp 10%", "light.living_arc_lamp", lit(10))
    expect("Movie: TV backlight on, warm", "light.living_tv_backlight", lit(20))
    expect("Movie: the rest off", "light.dining_pendant", off)

    bench.call("cover.close_cover", "cover.master_curtain")
    run("morning", bedroom_curtain=False)
    expect("Morning: bedside on", "light.master_bedside_left", lit(70))
    expect("Morning: curtains open", "cover.living_curtain_left", lambda s: s["state"] == "open")
    expect("Morning (weekend): bedroom curtain stays closed", "cover.master_curtain", lambda s: s["state"] == "closed")
    run("morning")
    expect("Morning: bedroom curtain opens", "cover.master_curtain", lambda s: s["state"] == "open")
    expect("Morning: living room soft daylight", "light.govee_floor_lamp", lit(60, 4000))

    run("evening")
    expect("Evening: lamps warm 2700K", "light.living_arc_lamp", lit(60))
    expect("Evening: TV backlight warm", "light.living_tv_backlight", lit(40))

    run("focus")
    expect("Focus: office light 4000K at full", "light.office_ceiling", lit(100, 4000))
    expect("Focus: desk plug on", "switch.office_desk", lambda s: s["state"] == "on")

    reset(bench)
    run("welcome")
    expect("Welcome: entrance on", "light.entrance_ceiling", lit(70))
    expect("Welcome: hallway on", "light.corridor_ceiling", lit(70))
    expect("Welcome: then Evening", "light.living_mushroom_lamp", lit(60))

    # Good night, with something left as it is: one message.
    bench.call("input_boolean.turn_on", "input_boolean.bench_balcony_door")
    bench.wait("binary_sensor.balcony_door", lambda s: s["state"] == "on")
    messages = last_run(bench, "script.notify_nadav")
    bench.call("script.turn_on", "script.scene_good_night", variables={"bedside_seconds": 4})
    expect("Good night: everything else off", "light.living_arc_lamp", off)
    expect("Good night: bedside 10%", "light.master_bedside_right", lit(10))
    expect(
        "Good night: message, balcony door open",
        "script.notify_nadav",
        lambda s: s["attributes"].get("last_triggered") != messages,
    )
    expect("Good night: bedside off after the wait", "light.master_bedside_right", off)

    # ...and with nothing to report: no message.
    bench.call("input_boolean.turn_off", "input_boolean.bench_balcony_door")
    bench.wait("binary_sensor.balcony_door", lambda s: s["state"] == "off")
    messages = last_run(bench, "script.notify_nadav")
    run("good_night", bedside_seconds=0)
    expect(
        "Good night: no message when all is closed",
        "script.notify_nadav",
        lambda s: s["attributes"].get("last_triggered") == messages,
    )

    # Away: the vacuum starts only if it has not run today.
    yesterday = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - 26 * 3600))
    bench.set_state("sensor.vacuum_last_run", yesterday)
    bench.call("light.turn_on", "light.guest_ceiling")
    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    bench.call("input_boolean.turn_on", "input_boolean.bench_front_door")
    bench.wait("binary_sensor.front_door", lambda s: s["state"] == "on")
    messages = last_run(bench, "script.notify_nadav")
    run("away")
    expect("Away: lights off", "light.guest_ceiling", off)
    expect("Away: AC off", "climate.living_ac", off)
    expect("Away: vacuum starts", "vacuum.roborock", lambda s: s["state"] == "cleaning")
    expect("Away: vacuum run is recorded", "sensor.vacuum_last_run", lambda s: s["state"] != yesterday)
    expect(
        "Away: message, front door open",
        "script.notify_nadav",
        lambda s: s["attributes"].get("last_triggered") != messages,
    )
    bench.call("input_boolean.turn_off", "input_boolean.bench_front_door")
    bench.call("vacuum.return_to_base", "vacuum.roborock")
    expect("vacuum: docked again", "vacuum.roborock", lambda s: s["state"] == "docked")

    bench.call("light.turn_on", "light.guest_ceiling")
    run("away")
    expect("Away: lights off again", "light.guest_ceiling", off)
    expect("Away: vacuum already ran today, stays docked", "vacuum.roborock", lambda s: s["state"] == "docked")

    # Guest mode: Away does nothing.
    bench.call("input_boolean.turn_on", "input_boolean.guest_mode")
    bench.call("light.turn_on", "light.guest_ceiling")
    bench.wait("light.guest_ceiling", lambda s: s["state"] == "on")
    run("away")
    expect("Guest mode: Away leaves the lights alone", "light.guest_ceiling", lambda s: s["state"] == "on")

    reset(bench)


def smoke_routines(bench, expect):
    """Drive every routine (the automations in ha-config/packages) and check what it did.

    Events the bench can make (buttons, doors, motion, presence, alerts,
    temperature, power) are made for real. Time can't be faked: routines that
    start at a time are started with automation.trigger, which still checks
    their conditions, and the time-window sensors (work hours, night) are
    overwritten for the moment of the test.
    """

    def press(button, kind):
        bench.fire("bench_button_press", button=button, press=kind)

    def helper(name, on):
        bench.call(f"input_boolean.turn_{'on' if on else 'off'}", f"input_boolean.bench_{name}")

    def force(entity_id, state):
        bench.set_state(entity_id, state, bench.state(entity_id)["attributes"])

    def unforce(entity_id):
        bench.call("homeassistant.update_entity", entity_id)

    def trigger(automation, check_conditions=True, wait=True):
        """Run an automation now. wait=False for one that waits for something (a door)."""
        run = lambda: bench.call(  # noqa: E731
            "automation.trigger", f"automation.{automation}", skip_condition=not check_conditions
        )
        if wait:
            run()
        else:
            threading.Thread(target=run, daemon=True).start()

    messages = {"seen": last_run(bench, "script.notify_nadav")}

    def messaged(label):
        expect(label, "script.notify_nadav", lambda s: s["attributes"].get("last_triggered") != messages["seen"])
        messages["seen"] = last_run(bench, "script.notify_nadav")

    def quiet(label):
        time.sleep(1.5)
        expect(label, "script.notify_nadav", lambda s: s["attributes"].get("last_triggered") == messages["seen"])

    def stays(label, entity_id, check):
        time.sleep(1.5)
        expect(label, entity_id, check)

    def stopped(automation):
        """Stop a routine that is still waiting (a timer), without leaving it off."""
        bench.call("automation.turn_off", f"automation.{automation}")
        bench.call("automation.turn_on", f"automation.{automation}")

    print("Routines:")
    reset(bench)
    for entity_id in DEFAULT_TIMES:
        expect(f"A time is set: {entity_id}", entity_id, lambda s: s["state"] not in ("unknown", "00:00:00"))
    closed = lambda s: s["state"] == "closed"  # noqa: E731

    # --- Buttons
    press("sofa", "single")
    expect("Sofa button, press: Movie", "light.living_arc_lamp", lit(10))
    expect("Sofa button, press: Movie closes the curtains", "cover.living_curtain_left", closed)
    press("sofa", "double")
    expect("Sofa button, two presses: Dinner", "light.dining_pendant", lit(40))
    press("sofa", "hold")
    expect("Sofa button, hold: all lights off", "light.dining_pendant", off)
    expect("Sofa button, hold: all lights off (arc lamp)", "light.living_arc_lamp", off)

    bench.call("light.turn_on", "light.living_mushroom_lamp")
    press("nightstand", "single")
    expect("Nightstand button, press: Good night", "light.master_bedside_left", lit(10))
    expect("Nightstand button, press: Good night turns the rest off", "light.living_mushroom_lamp", off)
    press("nightstand", "double")
    expect("Nightstand button, two presses: reading light", "light.master_bedside_right", lit(40))
    expect("  ...and Good night's timer is stopped", "script.scene_good_night", off)
    press("nightstand", "single")
    expect("Nightstand button, press again: Good night", "script.scene_good_night", lambda s: s["state"] == "on")
    press("nightstand", "hold")
    expect("Nightstand button, hold: all lights off", "light.master_bedside_left", off)
    expect("  ...and Good night's timer is stopped", "script.scene_good_night", off)
    stays("  ...so the lamps stay off", "light.master_bedside_right", off)

    bench.call("light.turn_on", "light.office_ceiling")
    press("entrance", "single")
    expect("Entrance button, press: Away", "light.office_ceiling", off)
    bench.call("light.turn_on", "light.office_ceiling")
    press("entrance", "hold")
    expect("Entrance button, hold: all lights off", "light.office_ceiling", off)

    # --- Leaving and coming home
    reset(bench)
    bench.call("light.turn_on", "light.guest_ceiling")
    helper("nadav_home", False)
    expect("Leaving home: Away", "light.guest_ceiling", off)
    expect("Leaving home: nobody home", "binary_sensor.home_occupied", off)

    sun = bench.state("sun.sun")
    bench.set_state("sun.sun", "below_horizon", sun["attributes"])
    bench.call("input_boolean.turn_on", "input_boolean.guest_mode")
    helper("front_door", True)
    stays("Front door after dark, Guest mode on: no Welcome", "light.entrance_ceiling", off)
    helper("front_door", False)
    bench.call("input_boolean.turn_off", "input_boolean.guest_mode")
    helper("front_door", True)
    expect("Front door after dark, nobody home: Welcome", "light.entrance_ceiling", lit(70))
    expect("  ...then Evening", "light.living_mushroom_lamp", lit(60))
    helper("front_door", False)
    bench.set_state("sun.sun", sun["state"], sun["attributes"])
    helper("nadav_home", True)
    expect("Coming home: someone home", "binary_sensor.home_occupied", lambda s: s["state"] == "on")

    # --- Living room
    reset(bench)
    trigger("living_sunset")
    expect("Sunset, someone home: Evening", "light.living_arc_lamp", lit(60))
    trigger("living_curtains_at_dusk")
    expect("30 minutes after sunset: curtains close", "cover.living_curtain_right", closed)
    reset(bench)
    helper("nadav_home", False)
    expect("(away)", "binary_sensor.home_occupied", off)
    trigger("living_sunset")
    stays("Sunset, nobody home: no Evening", "light.living_arc_lamp", off)
    helper("nadav_home", True)
    bench.wait("binary_sensor.home_occupied", lambda s: s["state"] == "on")

    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=28)
    expect("Above 27°, someone home: AC cools", "climate.living_ac", lambda s: s["state"] == "cool")
    expect("  ...to 24°", "climate.living_ac", lambda s: s["attributes"].get("temperature") == 24)
    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=24)
    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="heat")
    bench.call("climate.set_temperature", "climate.living_ac", temperature=20)
    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=28)
    stays("Above 27° with the AC already on: left alone", "climate.living_ac", lambda s: s["state"] == "heat")
    bench.call("input_number.set_value", "input_number.bench_living_temperature", value=24)

    bench.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    bench.call("climate.set_temperature", "climate.living_ac", temperature=22)
    helper("balcony_door", True)
    trigger("balcony_door_pauses_ac", wait=False)
    expect("Balcony door open 5 min: AC pauses", "climate.living_ac", off)
    helper("balcony_door", False)
    expect("Balcony door closed: AC back on", "climate.living_ac", lambda s: s["state"] == "cool")
    expect("  ...at the same temperature", "climate.living_ac", lambda s: s["attributes"].get("temperature") == 22)

    # --- Bedroom: the wake-up routine starts Morning's 15-minute fade
    reset(bench)
    trigger("master_wake_up")
    expect(
        "Wake time: the bedroom starts to fade up",
        "light.master_bedside_left",
        lambda s: s["state"] == "on" and (s["attributes"].get("brightness") or 0) < 26,
    )
    expect("  ...Morning keeps running", "script.scene_morning", lambda s: s["state"] == "on")
    bench.call("script.turn_off", "script.scene_morning")

    # --- Corridor at night
    reset(bench)
    force("binary_sensor.home_night", "on")
    helper("corridor_motion", True)
    expect("Night, corridor motion: path light at 10%", "light.corridor_ceiling", lit(10, 2200))
    helper("corridor_motion", False)
    stopped("corridor_night_path")
    bench.call("light.turn_on", "light.corridor_ceiling", brightness_pct=80)
    helper("corridor_motion", True)
    stays(
        "Night, corridor motion, light turned up: left at 80%",
        "light.corridor_ceiling",
        lambda s: s["state"] == "on" and s["attributes"].get("brightness") == 204,
    )
    helper("corridor_motion", False)
    bench.call("light.turn_off", "light.corridor_ceiling")
    force("binary_sensor.home_night", "off")
    helper("corridor_motion", True)
    stays("Daytime, corridor motion: nothing", "light.corridor_ceiling", off)
    helper("corridor_motion", False)
    unforce("binary_sensor.home_night")

    # --- Office
    reset(bench)
    force("binary_sensor.office_work_hours", "on")
    helper("office_motion", True)
    expect("Work hours, office motion: Focus", "light.office_ceiling", lit(100, 4000))
    expect("  ...desk plug on", "switch.office_desk", lambda s: s["state"] == "on")
    helper("office_motion", False)
    trigger("office_idle_off")
    expect("15 min without motion: office light off", "light.office_ceiling", off)
    expect("  ...desk plug off", "switch.office_desk", off)
    force("binary_sensor.office_work_hours", "off")
    helper("office_motion", True)
    stays("Outside work hours, office motion: nothing", "light.office_ceiling", off)
    helper("office_motion", False)
    unforce("binary_sensor.office_work_hours")

    # Work hours follow the times set in the app.
    local = datetime.datetime.now(zoneinfo.ZoneInfo("Asia/Jerusalem"))
    if 1 <= local.hour <= 21:  # an hour either side without crossing midnight
        hhmm = lambda delta: (local + datetime.timedelta(hours=delta)).strftime("%H:%M:00")  # noqa: E731
        force("binary_sensor.home_workday", "on")
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_start", time=hhmm(-1))
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_end", time=hhmm(1))
        expect("Work hours set around now: in work hours", "binary_sensor.office_work_hours", lambda s: s["state"] == "on")
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_start", time=hhmm(1))
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_end", time=hhmm(2))
        expect("Work hours moved later: not in work hours", "binary_sensor.office_work_hours", off)
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_start", time="09:00:00")
        bench.call("input_datetime.set_datetime", "input_datetime.office_work_end", time="18:00:00")
        unforce("binary_sensor.home_workday")
        unforce("binary_sensor.office_work_hours")

    # --- Home Front alert
    reset(bench)
    bench.call("input_select.select_option", "input_select.bench_oref_alert", option="pre_alert")
    messaged("Early warning: a message")
    bench.call("input_select.select_option", "input_select.bench_oref_alert", option="alert")
    expect("Alert: mamad light full", "light.guest_ceiling", lit(100, 4000))
    expect("Alert: corridor light full", "light.corridor_ceiling", lit(100, 4000))
    messaged("Alert: a message")
    bench.call("input_select.select_option", "input_select.bench_oref_alert", option="ok")

    # --- Laundry
    bench.call("input_number.set_value", "input_number.bench_laundry_washer_power", value=450)
    expect("Washer above 10 W: running", "binary_sensor.laundry_washer_running", lambda s: s["state"] == "on")
    bench.call("input_number.set_value", "input_number.bench_laundry_washer_power", value=1)
    stays("Washer drops to 1 W: still running for now", "binary_sensor.laundry_washer_running", lambda s: s["state"] == "on")
    # The three minutes below 3 W, skipped.
    bench.set_state("binary_sensor.laundry_washer_running", "off", {"device_class": "running"})
    messaged("Washer finished: Laundry's done")
    bench.call("input_number.set_value", "input_number.bench_laundry_washer_power", value=0)

    # --- Vacuum
    bench.call("input_select.select_option", "input_select.bench_vacuum_state", option="error")
    messaged("Vacuum error: a message")
    bench.call("input_select.select_option", "input_select.bench_vacuum_state", option="docked")

    # --- Balcony watering
    bench.call("input_select.select_option", "input_select.bench_weather", option="rainy")
    expect("Rain is recorded", "sensor.balcony_last_rain", lambda s: s["state"] not in ("unknown", "unavailable"))
    bench.call("input_select.select_option", "input_select.bench_weather", option="sunny")
    trigger("balcony_watering_reminder", check_conditions=False)
    quiet("Watering day after rain: no reminder")
    two_days_ago = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - 48 * 3600))
    bench.set_state("sensor.balcony_last_rain", two_days_ago, {"device_class": "timestamp"})
    trigger("balcony_watering_reminder", check_conditions=False)
    messaged("Watering day, no recent rain: reminder")
    trigger("balcony_watering_reminder")
    quiet("Less than three days later: no reminder")

    reset(bench)


def main(argv):
    command = argv[1] if len(argv) > 1 else ""
    if command == "setup":
        connect()
        print(f"Bench ready: {URL}  (login: {USERNAME} / {PASSWORD})")
        return 0
    if command == "smoke":
        return smoke(Bench(connect()))
    if command == "press" and len(argv) == 4:
        Bench(connect()).fire("bench_button_press", button=argv[2], press=argv[3])
        print(f"Pressed {argv[2]} button: {argv[3]}")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
