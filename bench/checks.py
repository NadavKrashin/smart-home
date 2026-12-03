"""The smoke test's checks: one small function per scene, per routine and per
kind of fake device. smoke.py explains how a check is written and runs them.

To add a scene or a routine, add a function here with `@check("<its entity
id>")`. The run fails until every scene and routine in docs/plan.md has one.
"""

from __future__ import annotations

import datetime
import time
import zoneinfo

from smoke import Tester, check, dimmer_than, is_state, lit, off, on, planned, planned_entities

# The default times that automation.home_default_times sets on a fresh install
# (ha-config/packages/helpers.yaml, and plan.md's "Defaults agreed with the
# owner"). Checked below, so a default changed in one place fails here.
DEFAULT_TIMES = {
    "input_datetime.wake_time": "07:00:00",
    "input_datetime.office_work_start": "09:00:00",
    "input_datetime.office_work_end": "18:00:00",
    "input_datetime.home_night_start": "23:00:00",
    "input_datetime.balcony_watering_time": "18:00:00",
    "input_datetime.home_holiday_lights_off": "22:30:00",
}

LIGHTS = planned("light.")
BEDSIDE_LAMPS = ["light.master_bedside_left", "light.master_bedside_right"]
CURTAINS = planned("cover.")
LIVING_CURTAINS = ["cover.living_curtain_left", "cover.living_curtain_right"]
MOVIE_KEEPS_ON = ["light.living_tv_backlight", "light.living_arc_lamp"]
HOLIDAY_LAMPS = ["light.living_mushroom_lamp", "light.govee_floor_lamp"]


def hours_ago(hours: float) -> str:
    """A moment in the past, as a timestamp sensor's state."""
    return time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - hours * 3600))


# --- The plan and the config agree ---------------------------------------------


@check()
def planned_entities_exist(t: Tester) -> None:
    """Entities from docs/plan.md"""
    states = t.bench.states()
    for entity_id in planned_entities():
        if entity_id not in states:
            t.failed(entity_id, "it does not exist")
        elif states[entity_id]["state"] == "unavailable":
            t.failed(entity_id, "it is unavailable")
        else:
            t.passed(entity_id)


@check()
def groups_match_the_plan(t: Tester) -> None:
    """Sets of devices (groups.yaml)"""
    everything = set(planned_entities())
    members = {group: t.state(group)["attributes"].get("entity_id", []) for group in planned("group.")}

    in_group = sorted(members["group.home_lights"])
    if in_group == LIGHTS:
        t.passed("group.home_lights is every light in the plan")
    else:
        t.failed("group.home_lights is every light in the plan", f"it has {in_group}, the plan has {LIGHTS}")

    for group, entity_ids in members.items():
        unknown = sorted(set(entity_ids) - everything)
        if not entity_ids:
            t.failed(f"{group} has members", "it is empty")
        elif unknown:
            t.failed(f"{group} only has planned entities", f"not in the plan: {unknown}")
        else:
            t.passed(f"{group} only has planned entities")


@check("automation.home_default_times")
def default_times(t: Tester) -> None:
    """Default times"""
    times = planned("input_datetime.")
    if sorted(DEFAULT_TIMES) == times:
        t.passed("every time in the plan has a default")
    else:
        t.failed("every time in the plan has a default", f"DEFAULT_TIMES has {sorted(DEFAULT_TIMES)}, the plan {times}")
    # Run by hand it sets them all again (on a fresh install it runs once, by itself).
    t.trigger("automation.home_default_times", check_conditions=False)
    for entity_id, default in DEFAULT_TIMES.items():
        t.expect(f"{entity_id} is {default}", entity_id, is_state(default))


# --- The fake devices respond --------------------------------------------------


@check()
def fake_light(t: Tester) -> None:
    """Fake light"""
    t.call("light.turn_on", "light.dining_pendant", brightness_pct=40, color_temp_kelvin=2700)
    t.expect("on at 40%, 2700K", "light.dining_pendant", lit(40))
    t.call("light.turn_off", "light.dining_pendant")
    t.expect("off", "light.dining_pendant", off)
    t.helper("arc_lamp_unreachable", True)
    t.expect("arc lamp switched off at the wall: unavailable", "light.living_arc_lamp", is_state("unavailable"))
    t.helper("arc_lamp_unreachable", False)
    t.expect("arc lamp back", "light.living_arc_lamp", off)


@check()
def fake_curtain(t: Tester) -> None:
    """Fake curtain"""
    t.call("cover.close_cover", "cover.living_curtain_left")
    t.expect("close", "cover.living_curtain_left", is_state("closed"))
    t.call("cover.open_cover", "cover.living_curtain_left")
    t.expect("open", "cover.living_curtain_left", is_state("open"))


@check()
def fake_ac(t: Tester) -> None:
    """Fake AC and room temperature"""
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    t.call("climate.set_temperature", "climate.living_ac", temperature=24)
    t.expect(
        "cool to 24", "climate.living_ac", lambda s: s["state"] == "cool" and s["attributes"].get("temperature") == 24
    )
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
    t.expect("off", "climate.living_ac", off)
    # 26.5: a reading that does not start the "too warm" routine.
    t.number("living_temperature", 26.5)
    t.expect("temperature sensor reads 26.5", "sensor.living_temperature", is_state("26.5"))
    t.expect("the AC reads the room", "climate.living_ac", lambda s: s["attributes"].get("current_temperature") == 26.5)


@check()
def fake_plug(t: Tester) -> None:
    """Fake plug"""
    t.call("switch.turn_on", "switch.office_desk")
    t.expect("on", "switch.office_desk", on)
    t.call("switch.turn_off", "switch.office_desk")
    t.expect("off", "switch.office_desk", off)


@check()
def fake_sensors(t: Tester) -> None:
    """Fake doors, motion and alert feed"""
    t.helper("balcony_door", True)
    t.expect("door open", "binary_sensor.balcony_door", on)
    t.helper("balcony_door", False)
    t.expect("door closed", "binary_sensor.balcony_door", off)
    t.helper("entrance_motion", True)
    t.expect("motion", "binary_sensor.entrance_motion", on)
    t.helper("entrance_motion", False)
    t.expect("motion clear", "binary_sensor.entrance_motion", off)
    t.select("oref_alert", "alert")
    t.expect("alert", "sensor.oref_alert", is_state("alert"))
    t.select("oref_alert", "ok")
    t.expect("all clear", "sensor.oref_alert", is_state("ok"))


@check()
def fake_button(t: Tester) -> None:
    """Fake button"""
    before = t.state("event.entrance_button")["state"]
    # "triple": a press no routine acts on.
    t.press("entrance", "triple")
    t.expect(
        "a press is a new state with its kind",
        "event.entrance_button",
        lambda s: s["state"] != before and s["attributes"].get("event_type") == "triple",
    )


@check()
def fake_vacuum(t: Tester) -> None:
    """Fake vacuum"""
    t.call("vacuum.start", "vacuum.roborock")
    t.expect("cleaning", "vacuum.roborock", is_state("cleaning"))
    t.call("vacuum.return_to_base", "vacuum.roborock")
    t.expect("returning", "vacuum.roborock", is_state("returning"))
    t.expect("docked", "vacuum.roborock", is_state("docked"))


@check()
def fake_presence(t: Tester) -> None:
    """Fake presence"""
    t.helper("nadav_home", False)
    t.expect("away", "person.nadav", is_state("not_home"))
    t.helper("nadav_home", True)
    t.expect("home", "person.nadav", is_state("home"))


# --- Scenes (ha-config/packages/scenes.yaml) -----------------------------------


@check("script.scene_morning")
def morning(t: Tester) -> None:
    """Scene: Morning"""
    t.call("cover.close_cover", planned("cover."))
    t.run_scene("script.scene_morning", bedroom_curtain=False)
    t.expect_each("bedside lamps on at 70%", BEDSIDE_LAMPS, lit(70))
    t.expect_each("living curtains open", LIVING_CURTAINS, is_state("open"))
    t.expect("weekend: bedroom curtain stays closed", "cover.master_curtain", is_state("closed"))
    t.run_scene("script.scene_morning")
    t.expect("bedroom curtain opens", "cover.master_curtain", is_state("open"))
    t.expect("living room soft daylight", "light.govee_floor_lamp", lit(60, 4000))


@check("script.scene_evening")
def evening(t: Tester) -> None:
    """Scene: Evening"""
    t.run_scene("script.scene_evening")
    t.expect("lamps warm 2700K", "light.living_arc_lamp", lit(60))
    t.expect("TV backlight warm", "light.living_tv_backlight", lit(40))
    # The curtains follow the real sun (from 30 minutes after sunset), which
    # cannot be faked: which of the two is checked depends on when this runs.
    elevation = t.state("sun.sun")["attributes"]["elevation"]
    if elevation > 0:
        t.stays("by day: the curtains are left open", "cover.master_curtain", is_state("open"))
    elif elevation < -8:
        t.expect_each("after dark: every curtain closes", CURTAINS, is_state("closed"))
    else:
        t.skip("the curtains", "the sun is just below the horizon: run it by day or after dark")


@check("script.scene_dinner")
def dinner(t: Tester) -> None:
    """Scene: Dinner"""
    t.call("light.turn_on", "light.living_tv_backlight")
    t.run_scene("script.scene_dinner")
    t.expect("arc lamp 30%", "light.living_arc_lamp", lit(30))
    t.expect("pendant 40%", "light.dining_pendant", lit(40))
    t.expect("living lamps 30%", "light.living_mushroom_lamp", lit(30))
    t.expect("TV light off", "light.living_tv_backlight", off)


@check("script.scene_movie")
def movie(t: Tester) -> None:
    """Scene: Movie"""
    t.call("light.turn_on", LIGHTS)
    t.run_scene("script.scene_movie")
    t.expect_each("curtains closed", LIVING_CURTAINS, is_state("closed"))
    t.expect("arc lamp 10%", "light.living_arc_lamp", lit(10))
    t.expect("TV backlight on, warm", "light.living_tv_backlight", lit(20))
    t.expect_each("every other light off", [light for light in LIGHTS if light not in MOVIE_KEEPS_ON], off)


@check("script.scene_focus")
def focus(t: Tester) -> None:
    """Scene: Focus"""
    t.run_scene("script.scene_focus")
    t.expect("office light 4000K at full", "light.office_ceiling", lit(100, 4000))
    t.expect("desk plug on", "switch.office_desk", on)


@check("script.scene_good_night")
def good_night(t: Tester) -> None:
    """Scene: Good night"""
    t.call("light.turn_on", LIGHTS)
    t.helper("balcony_door", True)
    t.wait_for("binary_sensor.balcony_door", on, "the balcony door did not open")
    with t.message("something left as it is: one message", "Good night", "the balcony door is open"):
        t.call("script.turn_on", "script.scene_good_night", variables={"bedside_seconds": 4})
        t.expect_each("every other light off", [light for light in LIGHTS if light not in BEDSIDE_LAMPS], off)
        t.expect_each("bedside lamps 10%", BEDSIDE_LAMPS, lit(10))
        t.expect("bedroom curtain closed", "cover.master_curtain", is_state("closed"))
    t.expect_each("bedside lamps off after the wait", BEDSIDE_LAMPS, off)

    t.helper("balcony_door", False)
    t.wait_for("binary_sensor.balcony_door", off, "the balcony door did not close")
    with t.no_message("all closed: no message"):
        t.run_scene("script.scene_good_night", bedside_seconds=0)


@check("script.scene_away")
def away(t: Tester) -> None:
    """Scene: Away"""
    # The vacuum starts only if it has not run today.
    t.bench.set_state("sensor.vacuum_last_run", hours_ago(26))
    yesterday = t.state("sensor.vacuum_last_run")["state"]
    t.call("light.turn_on", LIGHTS)
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    t.helper("front_door", True)
    t.wait_for("binary_sensor.front_door", on, "the front door did not open")
    with t.message("a door left open: a message", "Away", "front door"):
        t.run_scene("script.scene_away")
    t.expect_each("all lights off", LIGHTS, off)
    t.expect("AC off", "climate.living_ac", off)
    t.expect("vacuum starts", "vacuum.roborock", is_state("cleaning"))
    t.expect("the vacuum's run is recorded", "sensor.vacuum_last_run", lambda s: s["state"] != yesterday)
    t.helper("front_door", False)
    t.call("vacuum.return_to_base", "vacuum.roborock")
    t.expect("vacuum docked again", "vacuum.roborock", is_state("docked"))

    t.call("light.turn_on", "light.guest_ceiling")
    t.run_scene("script.scene_away")
    t.expect("again: lights off", "light.guest_ceiling", off)
    t.stays("again: the vacuum already ran today, stays docked", "vacuum.roborock", is_state("docked"))

    t.call("input_boolean.turn_on", "input_boolean.guest_mode")
    t.call("light.turn_on", "light.guest_ceiling")
    t.wait_for("light.guest_ceiling", on, "the light did not turn on")
    t.run_scene("script.scene_away")
    t.stays("Guest mode: Away leaves the lights alone", "light.guest_ceiling", on)


@check("script.scene_welcome")
def welcome(t: Tester) -> None:
    """Scene: Welcome"""
    t.run_scene("script.scene_welcome")
    t.expect("entrance on", "light.entrance_ceiling", lit(70))
    t.expect("hallway on", "light.corridor_ceiling", lit(70))
    t.expect("then Evening", "light.living_mushroom_lamp", lit(60))


# --- Buttons (buttons.yaml) -----------------------------------------------------


@check("automation.living_sofa_button")
def sofa_button(t: Tester) -> None:
    """Sofa button"""
    t.press("sofa", "single")
    t.expect("press: Movie", "light.living_arc_lamp", lit(10))
    t.expect_each("press: Movie closes the curtains", LIVING_CURTAINS, is_state("closed"))
    t.press("sofa", "double")
    t.expect("two presses: Dinner", "light.dining_pendant", lit(40))
    t.call("light.turn_on", LIGHTS)
    t.press("sofa", "hold")
    t.expect_each("hold: all lights off", LIGHTS, off)
    with t.logged("a press it does not know: a warning in the log", 'event.sofa_button sent the press "triple"'):
        t.press("sofa", "triple")
    t.stays("  ...and nothing happens", "light.living_arc_lamp", off)


@check("automation.master_nightstand_button")
def nightstand_button(t: Tester) -> None:
    """Nightstand button"""
    t.call("light.turn_on", "light.living_mushroom_lamp")
    t.press("nightstand", "single")
    t.expect_each("press: Good night", BEDSIDE_LAMPS, lit(10))
    t.expect("press: Good night turns the rest off", "light.living_mushroom_lamp", off)
    t.press("nightstand", "double")
    t.expect_each("two presses: reading light", BEDSIDE_LAMPS, lit(40))
    t.expect("  ...and Good night's timer is stopped", "script.scene_good_night", off)
    t.press("nightstand", "single")
    t.expect("press again: Good night", "script.scene_good_night", on)
    t.press("nightstand", "hold")
    t.expect_each("hold: all lights off", BEDSIDE_LAMPS, off)
    t.expect("  ...and Good night's timer is stopped", "script.scene_good_night", off)
    t.stays("  ...so the lamps stay off", "light.master_bedside_right", off)


@check("automation.entrance_button")
def entrance_button(t: Tester) -> None:
    """Entrance button"""
    t.call("light.turn_on", "light.office_ceiling")
    t.press("entrance", "single")
    t.expect("press: Away", "light.office_ceiling", off)
    t.call("light.turn_on", "light.office_ceiling")
    t.press("entrance", "hold")
    t.expect("hold: all lights off", "light.office_ceiling", off)


# --- Leaving and coming home (presence.yaml) -----------------------------------


@check("automation.home_away")
def leaving_home(t: Tester) -> None:
    """Leaving home"""
    away = "automation.home_away"
    t.call("light.turn_on", "light.guest_ceiling")
    with t.not_triggered("the phone leaves: no Away yet", away):
        t.helper("nadav_home", False)
    t.stays("  ...the lights are still on", "light.guest_ceiling", on)
    t.expect("  ...but nobody is home", "binary_sensor.home_occupied", off)
    # The three minutes away, skipped: started as its trigger would start it.
    # (Not checked: that coming back within the three minutes calls it off.)
    t.trigger(away)
    t.expect("away for 3 minutes: Away", "light.guest_ceiling", off)
    t.helper("nadav_home", True)
    t.expect("coming home: someone home", "binary_sensor.home_occupied", on)


@check()
def presence_not_known(t: Tester) -> None:
    """Presence not known counts as home"""
    # The phone not set up yet, or its tracker lost.
    with t.forced("person.nadav", "unavailable"):
        t.stays("the phone is unavailable: still someone home", "binary_sensor.home_occupied", on)
    with t.forced("person.nadav", "unknown"):
        t.stays("the phone is unknown: still someone home", "binary_sensor.home_occupied", on)
        welcome = "automation.entrance_welcome"
        with (
            t.forced("sun.sun", "below_horizon"),
            t.not_triggered("  ...so no Welcome at the door after dark", welcome),
        ):
            t.helper("front_door", True)


@check("automation.entrance_welcome")
def coming_home(t: Tester) -> None:
    """Welcome at the front door"""
    t.presence(home=False)
    with t.forced("sun.sun", "below_horizon"):
        t.call("input_boolean.turn_on", "input_boolean.guest_mode")
        with t.not_triggered("after dark, Guest mode on: no Welcome", "automation.entrance_welcome"):
            t.helper("front_door", True)
        t.stays("  ...the entrance stays dark", "light.entrance_ceiling", off)
        t.helper("front_door", False)
        t.call("input_boolean.turn_off", "input_boolean.guest_mode")
        t.wait_for("binary_sensor.front_door", off, "the front door did not close")
        t.helper("front_door", True)
        t.expect("after dark, nobody home: Welcome", "light.entrance_ceiling", lit(70))
        t.expect("  ...then Evening", "light.living_mushroom_lamp", lit(60))
        t.helper("front_door", False)

    t.call("light.turn_off", LIGHTS)
    t.wait_for("binary_sensor.front_door", off, "the front door did not close")
    with t.forced("sun.sun", "above_horizon"), t.not_triggered("by day: no Welcome", "automation.entrance_welcome"):
        t.helper("front_door", True)


# --- Living room (lighting.yaml, climate.yaml) ----------------------------------


@check("automation.living_sunset")
def sunset(t: Tester) -> None:
    """Sunset"""
    t.trigger("automation.living_sunset")
    t.expect("someone home: Evening", "light.living_arc_lamp", lit(60))
    t.call("light.turn_off", LIGHTS)
    t.presence(home=False)
    with t.not_triggered("nobody home: no Evening", "automation.living_sunset"):
        t.trigger("automation.living_sunset")
    t.stays("  ...the lamps stay off", "light.living_arc_lamp", off)


@check("automation.living_curtains_at_dusk")
def curtains_at_dusk(t: Tester) -> None:
    """Curtains at dusk"""
    t.trigger("automation.living_curtains_at_dusk")
    t.expect_each("30 minutes after sunset: every curtain closes", CURTAINS, is_state("closed"))


@check("automation.living_too_warm")
def too_warm(t: Tester) -> None:
    """Too warm"""
    t.number("living_temperature", 28)
    t.expect("above 27°, someone home: AC cools", "climate.living_ac", is_state("cool"))
    t.expect("  ...to 24°", "climate.living_ac", lambda s: s["attributes"].get("temperature") == 24)

    t.number("living_temperature", 24)
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="heat")
    t.call("climate.set_temperature", "climate.living_ac", temperature=20)
    with t.not_triggered("above 27° with the AC already on: left alone", "automation.living_too_warm"):
        t.number("living_temperature", 28)
    t.stays("  ...still heating", "climate.living_ac", is_state("heat"))

    t.number("living_temperature", 24)
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
    t.presence(home=False)
    with t.not_triggered("above 27° with nobody home: nothing", "automation.living_too_warm"):
        t.number("living_temperature", 28)
    t.presence(home=True)
    t.expect("coming home to a warm flat: AC cools", "climate.living_ac", is_state("cool"))

    t.number("living_temperature", 24)
    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="off")
    t.helper("balcony_door", True)
    t.wait_for("binary_sensor.balcony_door", on, "the balcony door did not open")
    with t.not_triggered("above 27° with the balcony door open: nothing", "automation.living_too_warm"):
        t.number("living_temperature", 28)
    t.stays("  ...the AC stays off", "climate.living_ac", off)
    t.helper("balcony_door", False)
    t.expect(
        "the door closes on a warm room: AC cools a moment later", "climate.living_ac", is_state("cool"), timeout=25
    )


@check("automation.balcony_door_pauses_ac")
def balcony_door_pauses_ac(t: Tester) -> None:
    """Balcony door pauses the AC"""
    pause = "automation.balcony_door_pauses_ac"
    t.helper("balcony_door", True)
    t.wait_for("binary_sensor.balcony_door", on, "the balcony door did not open")
    with t.not_triggered("door open, AC off: nothing to pause", pause):
        t.trigger(pause)

    t.call("climate.set_hvac_mode", "climate.living_ac", hvac_mode="cool")
    t.call("climate.set_temperature", "climate.living_ac", temperature=22)
    # It waits for the door, so it runs in the background.
    t.trigger(pause, background=True)
    t.expect("door open 5 minutes with the AC on: AC pauses", "climate.living_ac", off)
    t.helper("balcony_door", False)
    t.expect("door closed: AC back on", "climate.living_ac", is_state("cool"))
    t.expect("  ...at the same temperature", "climate.living_ac", lambda s: s["attributes"].get("temperature") == 22)

    with t.not_triggered("AC on, door closed: nothing to pause", pause):
        t.trigger(pause)


# --- Bedroom, corridor, office (lighting.yaml) ---------------------------------


@check("automation.master_wake_up")
def wake_up(t: Tester) -> None:
    """Wake up"""
    t.trigger("automation.master_wake_up")
    t.expect("the bedroom starts to fade up, dim", "light.master_bedside_left", dimmer_than(10))
    t.expect("  ...and Morning keeps running (15 minutes)", "script.scene_morning", on)
    t.call("script.turn_off", "script.scene_morning")
    t.call("light.turn_off", BEDSIDE_LAMPS)
    t.presence(home=False)
    with t.not_triggered("nobody home: no Morning", "automation.master_wake_up"):
        t.trigger("automation.master_wake_up")


@check("automation.corridor_night_path")
def corridor_night_path(t: Tester) -> None:
    """Corridor night path"""
    path = "automation.corridor_night_path"
    light = "light.corridor_ceiling"
    with t.forced("binary_sensor.home_night", "on"):
        t.helper("corridor_motion", True)
        t.expect("night, motion: path light at 10%, 2200K", light, lit(10, 2200))
        t.helper("corridor_motion", False)
        t.wait_for("binary_sensor.corridor_motion", off, "the motion did not clear")
        t.stays("motion just stopped: still on", light, lit(10, 2200))
        # The two minutes without motion, skipped: run it as its second trigger would.
        t.trigger(path)
        t.expect("two minutes after the motion stops: off", light, off)

        t.call("light.turn_on", light, brightness_pct=80)
        with t.not_triggered("night, motion, light turned up: left alone", path):
            t.helper("corridor_motion", True)
        t.stays("  ...still at 80%", light, lambda s: s["state"] == "on" and s["attributes"].get("brightness") == 204)
        t.helper("corridor_motion", False)
        t.wait_for("binary_sensor.corridor_motion", off, "the motion did not clear")
        with t.not_triggered("  ...and not turned off after the motion stops", path):
            t.trigger(path)
        t.stays("  ...still on", light, on)
        t.call("light.turn_off", light)

    with t.forced("binary_sensor.home_night", "off"):
        t.helper("corridor_motion", True)
        t.wait_for("binary_sensor.corridor_motion", on, "no motion")
        t.stays("daytime, motion: nothing", light, off)
        t.helper("corridor_motion", False)
        # A path light still on at sunrise goes off once the motion has stopped.
        t.call("light.turn_on", light, brightness_pct=10, color_temp_kelvin=2200)
        t.wait_for("binary_sensor.corridor_motion", off, "the motion did not clear")
        t.trigger(path)
        t.expect("daytime, path light left on: off after the motion stops", light, off)


@check("automation.office_motion_focus")
def office_motion(t: Tester) -> None:
    """Office: Focus on motion"""
    focus_on_motion = "automation.office_motion_focus"
    with t.forced("binary_sensor.office_work_hours", "on"):
        t.helper("office_motion", True)
        t.expect("work hours, motion: Focus", "light.office_ceiling", lit(100, 4000))
        t.expect("  ...desk plug on", "switch.office_desk", on)
        t.helper("office_motion", False)
        t.call("light.turn_off", "light.office_ceiling")

        t.presence(home=False)
        with t.not_triggered("work hours, motion, nobody home (the vacuum): nothing", focus_on_motion):
            t.helper("office_motion", True)
        t.stays("  ...the light stays off", "light.office_ceiling", off)
        t.helper("office_motion", False)
        t.presence(home=True)

    with t.forced("binary_sensor.office_work_hours", "off"):
        with t.not_triggered("outside work hours, motion: nothing", focus_on_motion):
            t.helper("office_motion", True)
        t.stays("  ...the light stays off", "light.office_ceiling", off)


@check("automation.office_idle_off")
def office_idle(t: Tester) -> None:
    """Office: idle off"""
    t.run_scene("script.scene_focus")
    t.wait_for("switch.office_desk", on, "Focus did not switch the desk plug on")
    t.trigger("automation.office_idle_off")
    t.expect("15 minutes without motion: light off", "light.office_ceiling", off)
    t.expect("  ...desk plug off", "switch.office_desk", off)


@check()
def work_hours_follow_the_times(t: Tester) -> None:
    """Work hours follow the times set in the app"""
    local = datetime.datetime.now(zoneinfo.ZoneInfo(t.bench.config()["time_zone"]))
    if not 1 <= local.hour <= 21:
        t.skip("work hours move with the times", "needs an hour either side of now within today; run it before 22:00")
        return

    def around_now(hours: int) -> str:
        return (local + datetime.timedelta(hours=hours)).strftime("%H:%M:00")

    start, end = "input_datetime.office_work_start", "input_datetime.office_work_end"
    before = {entity_id: t.state(entity_id)["state"] for entity_id in (start, end)}
    try:
        with t.forced("binary_sensor.home_workday", "on"):
            t.call("input_datetime.set_datetime", start, time=around_now(-1))
            t.call("input_datetime.set_datetime", end, time=around_now(1))
            t.expect("set around now: in work hours", "binary_sensor.office_work_hours", on)
            t.call("input_datetime.set_datetime", end, time=around_now(2))
            t.call("input_datetime.set_datetime", start, time=around_now(1))
            t.expect("moved later: not in work hours", "binary_sensor.office_work_hours", off)
        with t.forced("binary_sensor.home_workday", "off"):
            t.call("input_datetime.set_datetime", start, time=around_now(-1))
            t.expect("around now at the weekend: not in work hours", "binary_sensor.office_work_hours", off)
    finally:
        for entity_id, value in before.items():
            t.call("input_datetime.set_datetime", entity_id, time=value)


# --- Alerts, chores, balcony, holiday -------------------------------------------


@check("automation.guest_shelter_alert")
def home_front_alert(t: Tester) -> None:
    """Home Front alert"""
    with t.message("early warning: a message", "Home Front Command", "Early warning"):
        t.select("oref_alert", "pre_alert")
    t.stays("  ...and no lights", "light.guest_ceiling", off)
    with t.message("alert: a message", "Home Front Command", "Go to the mamad"):
        t.select("oref_alert", "alert")
        t.expect("alert: mamad light full", "light.guest_ceiling", lit(100, 4000))
        t.expect("alert: corridor light full", "light.corridor_ceiling", lit(100, 4000))
    with t.no_message("all clear: no message"):
        t.select("oref_alert", "ok")


@check("automation.laundry_done")
def laundry_done(t: Tester) -> None:
    """Laundry done"""
    running = "binary_sensor.laundry_washer_running"
    power = "sensor.laundry_washer_power"
    t.number("laundry_washer_power", 450)
    t.expect("above 10 W: running", running, on)

    with t.no_message("the plug drops off Wi-Fi mid-run: no message"), t.forced(power, "unavailable"):
        t.expect("no reading: not known, not 'finished'", running, is_state("unavailable"))
    t.expect("the reading is back: running", running, on)

    t.number("laundry_washer_power", 1)
    t.stays("drops to 1 W: still running for now", running, on)
    with t.message("finished: Laundry's done", "Laundry", "Laundry's done"):
        # The three minutes below 3 W, skipped. Written and left: the sensor
        # itself says "off" three minutes from now, which then changes nothing.
        t.bench.set_state(running, "off")


@check("automation.vacuum_needs_attention")
def vacuum_needs_attention(t: Tester) -> None:
    """Vacuum needs attention"""
    with t.message("error: a message", "Vacuum", "The vacuum needs you"):
        t.select("vacuum_state", "error")


@check("automation.balcony_watering_reminder")
def watering_reminder(t: Tester) -> None:
    """Watering reminder"""
    reminder = "automation.balcony_watering_reminder"
    last_rain = "sensor.balcony_last_rain"

    def watering_day() -> None:
        """The reminder time on a day it is due (the three days are a condition; skipped)."""
        t.trigger(reminder, check_conditions=False)

    before = t.state(last_rain)["state"]
    t.select("weather", "rainy")
    t.expect("rain is recorded", last_rain, lambda s: s["state"] not in ("unknown", "unavailable", before))

    # Still raining, though the rain started two days ago.
    with t.forced(last_rain, hours_ago(48)), t.no_message("watering day, raining now: no reminder"):
        watering_day()

    t.select("weather", "sunny")
    with t.no_message("watering day, it rained in the last 24 hours: no reminder"):
        watering_day()

    with t.forced(last_rain, hours_ago(48)):
        with t.message("watering day, no recent rain: reminder", "Balcony", "water the olive trees"):
            watering_day()
        with t.not_triggered("less than three days later: no reminder", reminder):
            t.trigger(reminder)


@check("automation.home_holiday_lights")
def holiday_lights(t: Tester) -> None:
    """Holiday lights"""
    holiday = "automation.home_holiday_lights"
    # Run by hand it skips the random delay: on after dark, off by day.
    with t.forced("sun.sun", "below_horizon"):
        with t.not_triggered("Holiday mode off: nothing", holiday):
            t.trigger(holiday)
        t.call("input_boolean.turn_on", "input_boolean.holiday_mode")
        t.trigger(holiday)
        t.expect_each("Holiday mode, evening: lamps on at 50%", HOLIDAY_LAMPS, lit(50))
        t.stays("  ...only those lamps", "light.living_arc_lamp", off)
    with t.forced("sun.sun", "above_horizon"):
        t.trigger(holiday)
        t.expect_each("Holiday mode, late: lamps off", HOLIDAY_LAMPS, off)
