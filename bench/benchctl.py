#!/usr/bin/env python3
"""Drive the local test bench over Home Assistant's HTTP API.

    benchctl.py setup   wait for the bench, create the bench user on first run
    benchctl.py smoke   check every entity in docs/plan.md exists and responds
    benchctl.py press BUTTON PRESS   simulate a button press (sofa single, ...)

Standard library only, so it runs anywhere Python 3 does (laptop and CI).
Only ever talks to the bench: the URL is fixed to localhost on purpose.
"""

import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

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

    if failures:
        print(f"\n{len(failures)} failure(s):")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print("\nBench OK.")
    return 0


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
