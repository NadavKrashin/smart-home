#!/usr/bin/env python3
"""Drive the local test bench over Home Assistant's HTTP API.

    benchctl.py setup                wait for the bench, create the bench user on first run
    benchctl.py smoke [-k TEXT]      check the planned entities, then run every scene and routine
    benchctl.py press BUTTON PRESS   simulate a button press (sofa single, ...)

This file is the plumbing: the HTTP client, first-run onboarding, the `Bench`
class and the command line. The smoke test's machinery is in smoke.py and the
checks themselves, one small function each, are in checks.py.

Standard library only, so it runs anywhere Python 3 does (laptop and CI).
Only ever talks to the bench: the URL is fixed to localhost on purpose.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from typing import Any

URL = "http://127.0.0.1:8123"
CLIENT_ID = URL + "/"
USERNAME = "bench"
PASSWORD = "bench"  # throwaway instance, bound to localhost
BUTTONS = ("sofa", "nightstand", "entrance")
# "triple" is a press no routine knows (bench_devices.yaml).
PRESSES = ("single", "double", "hold", "triple")
START_TIMEOUT = 180  # seconds for Home Assistant to come up
REQUEST_TIMEOUT = 30

# A state as Home Assistant's API returns it: entity_id, state, attributes, ...
State = dict[str, Any]

# Never route localhost through a proxy.
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class BenchError(RuntimeError):
    """The bench refused a request."""


def request(
    method: str, path: str, body: dict[str, Any] | None = None, token: str | None = None, form: bool = False
) -> tuple[int, bytes]:
    """Send one request to the bench; return (status, raw body)."""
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
        with _opener.open(req, timeout=REQUEST_TIMEOUT) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def http(
    method: str, path: str, body: dict[str, Any] | None = None, token: str | None = None, form: bool = False
) -> tuple[int, Any]:
    """Send one request to the bench; return (status, parsed JSON or None)."""
    status, raw = request(method, path, body, token, form)
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, None


# --- Signing in ---------------------------------------------------------------


def wait_for_bench_user(timeout: int = START_TIMEOUT) -> bool:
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


def token_from_code(code: str) -> str:
    status, tokens = http(
        "POST",
        "/auth/token",
        {"grant_type": "authorization_code", "code": code, "client_id": CLIENT_ID},
        form=True,
    )
    if status != 200:
        sys.exit(f"Token exchange failed ({status}): {tokens}")
    return tokens["access_token"]


def onboard() -> str:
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


def login() -> str:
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


def connect() -> str:
    """Wait for the bench, onboard if needed, return an access token."""
    token = login() if wait_for_bench_user() else onboard()
    deadline = time.monotonic() + START_TIMEOUT
    while time.monotonic() < deadline:
        status, config = http("GET", "/api/config", token=token)
        if status == 200 and config.get("state") == "RUNNING":
            return token
        time.sleep(1)
    sys.exit("Bench is up but Home Assistant never reached the RUNNING state.")


# --- The bench ----------------------------------------------------------------


class Bench:
    """The bench's Home Assistant: read states, call actions, fake the world."""

    def __init__(self, token: str) -> None:
        self.token = token

    def state(self, entity_id: str) -> State | None:
        """One entity's state, or None if it does not exist."""
        status, state = http("GET", f"/api/states/{entity_id}", token=self.token)
        return state if status == 200 else None

    def states(self) -> dict[str, State]:
        """Every state, by entity id."""
        status, states = http("GET", "/api/states", token=self.token)
        if status != 200:
            raise BenchError(f"Reading the states failed ({status}): {states}")
        return {state["entity_id"]: state for state in states}

    def config(self) -> dict[str, Any]:
        """Home Assistant's own settings (time zone, location, version)."""
        status, config = http("GET", "/api/config", token=self.token)
        if status != 200:
            raise BenchError(f"Reading the configuration failed ({status}): {config}")
        return config

    def log(self) -> str:
        """Home Assistant's log (warnings and errors) since it started."""
        status, raw = request("GET", "/api/error_log", token=self.token)
        if status != 200:
            raise BenchError(f"Reading the log failed ({status})")
        return raw.decode("utf-8", errors="replace")

    def call(self, action: str, entity_id: str | list[str], **data: Any) -> None:
        """Run a Home Assistant action, e.g. call("light.turn_on", "light.x", brightness_pct=40)."""
        domain, name = action.split(".")
        status, result = http(
            "POST",
            f"/api/services/{domain}/{name}",
            {"entity_id": entity_id, **data},
            token=self.token,
        )
        if status != 200:
            raise BenchError(f"{action} on {entity_id} failed ({status}): {result}")

    def set_state(self, entity_id: str, state: str) -> None:
        """Overwrite an entity's state, keeping its attributes, until the entity next updates itself."""
        current = self.state(entity_id)
        if current is None:
            raise BenchError(f"{entity_id} does not exist")
        self.write_state(entity_id, state, current["attributes"])

    def write_state(self, entity_id: str, state: str, attributes: dict[str, Any]) -> None:
        """Write a state and its attributes exactly as given."""
        body = {"state": state, "attributes": attributes}
        status, result = http("POST", f"/api/states/{entity_id}", body, token=self.token)
        if status not in (200, 201):
            raise BenchError(f"Setting {entity_id} failed ({status}): {result}")

    def fire(self, event_type: str, **data: Any) -> None:
        """Fire an event on Home Assistant's event bus."""
        status, result = http("POST", f"/api/events/{event_type}", data, token=self.token)
        if status != 200:
            raise BenchError(f"Firing {event_type} failed ({status}): {result}")

    def wait(self, entity_id: str, check: Callable[[State], bool], timeout: float = 10) -> tuple[State | None, bool]:
        """Poll until check(state) is true; return (last state seen, whether it became true)."""
        deadline = time.monotonic() + timeout
        state = None
        while True:
            state = self.state(entity_id)
            if state and check(state):
                return state, True
            if time.monotonic() >= deadline:
                return state, False
            time.sleep(0.2)


# --- Command line -------------------------------------------------------------


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="benchctl.py", description="Drive the local test bench. Never talks to the real hub."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("setup", help="wait for the bench; create the bench user on first run")
    smoke = commands.add_parser("smoke", help="check the planned entities, then run every scene and routine")
    smoke.add_argument("-k", metavar="TEXT", dest="only", help="run only the checks whose name or entity has TEXT")
    press = commands.add_parser("press", help="simulate a button press")
    press.add_argument("button", choices=BUTTONS)
    press.add_argument("press", choices=PRESSES)
    args = parser.parse_args(argv[1:])

    if args.command == "setup":
        connect()
        print(f"Bench ready: {URL}  (login: {USERNAME} / {PASSWORD})")
        return 0
    if args.command == "smoke":
        # Imported here: the checks are only needed, and only registered, for this command.
        import checks  # noqa: F401  (registers the checks)
        import smoke as smoke_test

        return smoke_test.run(Bench(connect()), args.only)
    Bench(connect()).fire("bench_button_press", button=args.button, press=args.press)
    print(f"Pressed {args.button} button: {args.press}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
