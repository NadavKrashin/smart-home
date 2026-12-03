"""The smoke test's machinery: what the plan expects, the check registry, the
helpers a check uses, and the runner. The checks themselves are in checks.py.

How a check is written:

    @check("automation.living_sunset")
    def sunset(t: Tester) -> None:
        '''Sunset'''
        t.trigger("automation.living_sunset")
        t.expect("someone home: Evening", "light.living_arc_lamp", lit(60))

- The decorator registers the function and says which entities it covers. The
  run fails if a scene or routine in docs/plan.md has no check.
- The docstring's first line is the name that is printed (and matched by -k).
- Every check starts from the same resting bench (`Tester.reset`), so checks
  do not depend on each other or on their order.
- `t.expect` waits for something to become true. `t.stays`, `t.no_message` and
  `t.not_triggered` say that something does not happen.
- Time cannot be faked. A routine that starts at a time is started with
  `t.trigger`, which still checks its conditions, and a time window (night,
  work hours, the sun) is overwritten for the moment with `t.forced`.
- An overwritten state lasts until the entity next reports its own, and
  `sun.sun` does every 15 seconds. If that happens inside a `t.forced` block,
  the check cannot be trusted and is run once more (`Disturbed`). The second
  run starts just after the entity reported, so keep a block that overwrites
  the sun to a few seconds and it always gets through.
"""

from __future__ import annotations

import pathlib
import re
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from benchctl import Bench, State

PLAN = pathlib.Path(__file__).resolve().parent.parent / "docs" / "plan.md"

# Every scene and routine in the plan must be covered by a check.
MUST_BE_COVERED = ("script.scene_", "automation.")

# Seconds to watch before saying "it did not happen".
SETTLE = 1.5

# The last message sent through script.notify_nadav (bench_devices.yaml).
LAST_MESSAGE = "sensor.bench_last_message"

# Bench helpers at rest, when that is not the obvious value. Every other
# `input_boolean.bench_*` rests off and every `input_select.bench_*` rests on
# its first option; an `input_number.bench_*` must be listed here.
BENCH_REST: dict[str, str | float] = {
    "input_boolean.bench_nadav_home": "on",
    "input_number.bench_living_temperature": 24,
    "input_number.bench_laundry_washer_power": 0,
}

Predicate = Callable[["State"], bool]


class CheckError(Exception):
    """A check could not go on (a step it needs did not happen)."""


class Disturbed(Exception):
    """A state the check had overwritten was replaced by the entity itself: run the check again."""


# --- What the plan expects ----------------------------------------------------


def planned_entities() -> list[str]:
    """Entity ids from the 'Naming convention' section of docs/plan.md."""
    text = PLAN.read_text(encoding="utf-8")
    section = re.search(r"^### Naming convention\n(.*?)(?=^#{1,3} )", text, re.S | re.M)
    if not section:
        raise CheckError(f"No 'Naming convention' section found in {PLAN}")
    ids = re.findall(r"`([a-z_]+\.[a-z0-9_]+)`", section.group(1))
    if not ids:
        raise CheckError(f"No entity ids found in the naming convention in {PLAN}")
    return sorted(set(ids))


def planned(prefix: str) -> list[str]:
    """The planned entity ids that start with `prefix`: planned("light.") is every light."""
    return [entity_id for entity_id in planned_entities() if entity_id.startswith(prefix)]


# --- The registry -------------------------------------------------------------


@dataclass(frozen=True)
class Check:
    name: str
    covers: tuple[str, ...]
    run: Callable[[Tester], None]

    def matches(self, text: str) -> bool:
        """For -k: the text is in the name, the function's name or a covered entity id."""
        text = text.lower()
        return any(text in candidate.lower() for candidate in (self.name, self.run.__name__, *self.covers))


CHECKS: list[Check] = []


def check(*covers: str) -> Callable[[Callable[[Tester], None]], Callable[[Tester], None]]:
    """Register a check. `covers` are the entity ids it exercises (may be none)."""

    def register(func: Callable[[Tester], None]) -> Callable[[Tester], None]:
        name = (func.__doc__ or func.__name__).strip().splitlines()[0]
        CHECKS.append(Check(name, covers, func))
        return func

    return register


# --- What a state should look like --------------------------------------------


def on(state: State) -> bool:
    return state["state"] == "on"


def off(state: State) -> bool:
    return state["state"] == "off"


def is_state(value: str) -> Predicate:
    return lambda state: state["state"] == value


def lit(pct: int, kelvin: int = 2700) -> Predicate:
    """A light that is on at this brightness (percent) and colour temperature."""

    def matches(state: State) -> bool:
        brightness = state["attributes"].get("brightness") or 0
        return (
            state["state"] == "on"
            and round(brightness / 255 * 100) == pct
            and state["attributes"].get("color_temp_kelvin") == kelvin
        )

    return matches


def dimmer_than(pct: int) -> Predicate:
    """A light that is on, below this brightness (percent)."""

    def matches(state: State) -> bool:
        brightness = state["attributes"].get("brightness") or 0
        return state["state"] == "on" and brightness / 255 * 100 < pct

    return matches


# --- What a check works with --------------------------------------------------


class Tester:
    """The bench as a check sees it: make something happen, then say what must follow."""

    def __init__(self, bench: Bench) -> None:
        self.bench = bench
        self.current = ""  # the check that is running, for failure messages
        # Results of the check that is running. The runner prints and keeps
        # them when the check ends, or drops them if it has to run again.
        self.lines: list[str] = []
        self.failures: list[str] = []
        self.skipped: list[str] = []

    # --- Results

    def passed(self, label: str) -> None:
        self.lines.append(f"  ok   {label}")

    def failed(self, label: str, detail: str) -> None:
        self.lines.append(f"  FAIL {label}")
        self.failures.append(f"{self.current}: {label}: {detail}")

    def skip(self, label: str, reason: str) -> None:
        """Say that something was not checked, and why."""
        self.lines.append(f"  skip {label} ({reason})")
        self.skipped.append(f"{self.current}: {label} ({reason})")

    # --- Reading

    def state(self, entity_id: str) -> State:
        state = self.bench.state(entity_id)
        if state is None:
            raise CheckError(f"{entity_id} does not exist")
        return state

    def last_triggered(self, entity_id: str) -> str | None:
        """When an automation or script last ran."""
        return self.state(entity_id)["attributes"].get("last_triggered")

    def wait_for(self, entity_id: str, predicate: Predicate, what: str, timeout: float = 10) -> None:
        """A step the check needs before it can go on. Not an assertion: it stops the check."""
        state, reached = self.bench.wait(entity_id, predicate, timeout)
        if not reached:
            raise CheckError(f"{what}: {entity_id} is {_shown(state)}")

    # --- Saying what must be true

    def expect(self, label: str, entity_id: str, predicate: Predicate, timeout: float = 10) -> None:
        """It becomes true within the timeout."""
        state, reached = self.bench.wait(entity_id, predicate, timeout)
        if reached:
            self.passed(label)
        else:
            self.failed(label, f"{entity_id} is {_shown(state)}")

    def expect_each(self, label: str, entity_ids: Iterable[str], predicate: Predicate) -> None:
        """It becomes true for every one of these entities."""
        wrong = []
        for entity_id in entity_ids:
            state, reached = self.bench.wait(entity_id, predicate)
            if not reached:
                wrong.append(f"{entity_id} is {_shown(state)}")
        if wrong:
            self.failed(label, "; ".join(wrong))
        else:
            self.passed(label)

    def stays(self, label: str, entity_id: str, predicate: Predicate) -> None:
        """It is true now and stays true for a moment: nothing changed it."""
        deadline = time.monotonic() + SETTLE
        while True:
            state = self.bench.state(entity_id)
            if not (state and predicate(state)):
                self.failed(label, f"{entity_id} is {_shown(state)}")
                return
            if time.monotonic() >= deadline:
                self.passed(label)
                return
            time.sleep(0.2)

    @contextmanager
    def not_triggered(self, label: str, automation: str) -> Iterator[None]:
        """Nothing in the block makes the routine run (its conditions hold it back)."""
        before = self.last_triggered(automation)
        yield
        time.sleep(SETTLE)
        after = self.last_triggered(automation)
        if after == before:
            self.passed(label)
        else:
            self.failed(label, f"{automation} ran at {after}")

    @contextmanager
    def message(self, label: str, title: str, text: str) -> Iterator[None]:
        """The block sends a message with this title, containing this text."""
        before = self.state(LAST_MESSAGE)["state"]
        yield

        def is_the_message(state: State) -> bool:
            sent = state["attributes"]
            return state["state"] != before and sent.get("title") == title and text in str(sent.get("message"))

        self.expect(label, LAST_MESSAGE, is_the_message)

    @contextmanager
    def no_message(self, label: str) -> Iterator[None]:
        """The block sends no message."""
        before = self.state(LAST_MESSAGE)["state"]
        yield
        time.sleep(SETTLE)
        after = self.state(LAST_MESSAGE)
        if after["state"] == before:
            self.passed(label)
        else:
            self.failed(label, f"a message was sent: {_shown(after)}")

    @contextmanager
    def logged(self, label: str, text: str) -> Iterator[None]:
        """The block writes a line containing this text to Home Assistant's log."""
        before = self.bench.log().count(text)
        yield
        deadline = time.monotonic() + 5
        while self.bench.log().count(text) <= before:
            if time.monotonic() >= deadline:
                self.failed(label, f"the log has no new line with {text!r}")
                return
            time.sleep(0.2)
        self.passed(label)

    # --- Making things happen

    def call(self, action: str, entity_id: str | list[str], **data: Any) -> None:
        self.bench.call(action, entity_id, **data)

    def helper(self, name: str, is_on: bool) -> None:
        """Flip a "Bench: ..." switch: helper("front_door", True) opens the front door."""
        self.call(f"input_boolean.turn_{'on' if is_on else 'off'}", f"input_boolean.bench_{name}")

    def select(self, name: str, option: str) -> None:
        """Set a "Bench: ..." list: select("weather", "rainy")."""
        self.call("input_select.select_option", f"input_select.bench_{name}", option=option)

    def number(self, name: str, value: float) -> None:
        """Set a "Bench: ..." number: number("living_temperature", 28)."""
        self.call("input_number.set_value", f"input_number.bench_{name}", value=value)

    def press(self, button: str, kind: str) -> None:
        self.bench.fire("bench_button_press", button=button, press=kind)

    def presence(self, home: bool) -> None:
        """Nadav comes home or leaves, and Home Assistant has noticed."""
        self.helper("nadav_home", home)
        self.wait_for("binary_sensor.home_occupied", on if home else off, "presence did not follow")

    def run_scene(self, scene: str, **variables: Any) -> None:
        """Start a scene and wait until its script has finished."""
        before = self.last_triggered(scene)
        self.call("script.turn_on", scene, variables=variables)
        self.wait_for(
            scene,
            lambda s: s["state"] == "off" and s["attributes"].get("last_triggered") != before,
            "the scene did not finish",
            timeout=20,
        )

    def trigger(self, automation: str, check_conditions: bool = True, background: bool = False) -> None:
        """Run a routine now, as if its trigger had fired.

        Its conditions still decide whether it runs, unless check_conditions is
        False. The call returns when the routine has finished, so a routine
        that waits for something (a door closing) needs background=True.
        """

        def run() -> None:
            try:
                self.call("automation.trigger", automation, skip_condition=not check_conditions)
            except Exception as error:  # noqa: BLE001  (a thread must report, not die)
                self.failed(f"run {automation}", str(error))

        if background:
            threading.Thread(target=run, daemon=True).start()
        else:
            run()

    @contextmanager
    def forced(self, entity_id: str, state: str) -> Iterator[None]:
        """Overwrite a state for the block (night, work hours, the sun), then give it back.

        Also given back when the block fails. If the entity reported its own
        state during the block, the block did not test what it meant to:
        that raises `Disturbed`, and the runner starts the check again.
        """
        saved = self.state(entity_id)
        self.bench.set_state(entity_id, state)
        try:
            yield
        finally:
            if self.state(entity_id)["state"] != state:
                # Its own, newer state is already there: nothing to give back.
                raise Disturbed(f"{entity_id} reported its own state while it was overwritten")
            self.bench.write_state(entity_id, saved["state"], saved["attributes"])

    # --- Starting point

    def reset(self) -> None:
        """Back to rest: nothing running, the world quiet, every device off or open.

        Only what is not already at rest is touched, so a reset is cheap and
        triggers as little as possible.
        """
        states = self.bench.states()

        def differs(entity_id: str, value: str) -> bool:
            return states.get(entity_id, {}).get("state") != value

        # Whatever is still running: scenes with a timer, routines waiting for something.
        running = [e for e in planned("script.") if not differs(e, "on")]
        if running:
            self.call("script.turn_off", running)
        for automation in planned("automation."):
            if states.get(automation, {}).get("attributes", {}).get("current", 0) > 0:
                self.call("automation.turn_off", automation)
            if differs(automation, "on") or states[automation]["attributes"].get("current", 0) > 0:
                self.call("automation.turn_on", automation)

        # The world: every "Bench: ..." helper.
        for entity_id, state in states.items():
            domain, name = entity_id.split(".", 1)
            if not name.startswith("bench_"):
                continue
            if domain == "input_boolean":
                rest = str(BENCH_REST.get(entity_id, "off"))
                if state["state"] != rest:
                    self.call(f"input_boolean.turn_{rest}", entity_id)
            elif domain == "input_select":
                rest = str(BENCH_REST.get(entity_id, state["attributes"]["options"][0]))
                if state["state"] != rest:
                    self.call("input_select.select_option", entity_id, option=rest)
            elif domain == "input_number":
                if entity_id not in BENCH_REST:
                    raise CheckError(f"{entity_id} has no resting value: add it to BENCH_REST in smoke.py")
                if float(state["state"]) != float(BENCH_REST[entity_id]):
                    self.call("input_number.set_value", entity_id, value=BENCH_REST[entity_id])
        for mode in ("input_boolean.guest_mode", "input_boolean.holiday_mode"):
            if differs(mode, "off"):
                self.call("input_boolean.turn_off", mode)
        self.wait_for("binary_sensor.home_occupied", on, "reset: nobody is home")
        self.wait_for("vacuum.roborock", is_state("docked"), "reset: the vacuum is not docked")

        # The devices.
        self.call("light.turn_off", planned("light."))
        self.call("cover.open_cover", planned("cover."))
        self.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
        self.call("switch.turn_off", planned("switch."))
        self.wait_for("climate.living_ac", off, "reset: the AC is not off")


def _shown(state: State | None) -> str:
    """A state as a failure message shows it."""
    if state is None:
        return "missing"
    return str({"state": state["state"], **state["attributes"]})


# --- The runner ---------------------------------------------------------------


def uncovered() -> list[str]:
    """Planned scenes and routines that no check covers."""
    covered = {entity_id for registered in CHECKS for entity_id in registered.covers}
    return [e for e in planned_entities() if e.startswith(MUST_BE_COVERED) and e not in covered]


def _run_one(registered: Check, tester: Tester) -> tuple[list[str], list[str]]:
    """Run one check from a resting bench, once more if the bench disturbed it.

    Prints its lines and returns its (failures, skipped steps).
    """
    print(f"{registered.name}:")
    tester.current = registered.name
    for attempt in (1, 2):
        tester.lines, tester.failures, tester.skipped = [], [], []
        try:
            tester.reset()
            registered.run(tester)
        except Disturbed as error:
            if attempt == 1:
                print(f"  again ({error})")
                continue
            tester.failed("the check ran undisturbed", f"twice: {error}")
        except Exception as error:  # noqa: BLE001  (one broken check must not hide the others)
            tester.failed("the check ran to its end", f"{type(error).__name__}: {error}")
        break
    print("\n".join(tester.lines))
    return tester.failures, tester.skipped


def run(bench: Bench, only: str | None = None) -> int:
    """Run the registered checks (all, or those matching `only`); return the exit code."""
    selected = [registered for registered in CHECKS if only is None or registered.matches(only)]
    if not selected:
        print(f"No check matches {only!r}.")
        return 2

    # Always checked, whatever was selected: a scene or routine without a check is a hole.
    failures = [f"No check covers {entity_id}: add one to bench/checks.py" for entity_id in uncovered()]
    skipped: list[str] = []

    tester = Tester(bench)
    for registered in selected:
        failed_here, skipped_here = _run_one(registered, tester)
        failures += failed_here
        skipped += skipped_here
    try:
        tester.reset()
    except Exception as error:  # noqa: BLE001  (still print the summary)
        failures.append(f"After the last check: the bench did not go back to rest: {type(error).__name__}: {error}")

    print(f"\n{len(selected)} check(s) run" + (f", {len(skipped)} step(s) skipped" if skipped else ""))
    if failures:
        print(f"{len(failures)} failure(s):")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print("Bench OK.")
    return 0
