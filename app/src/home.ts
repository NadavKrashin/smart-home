// The apartment as the app sees it: rooms and their floor plan rectangles, the
// devices in them, the scenes, the routines and the settings beside them.
//
// Entity ids and coordinates come from docs/plan.md; home.test.ts fails if this
// file and the plan disagree, so a change starts in the plan, not here. Labels,
// the one-line "does" texts and the door marks are the app's own.
//
// Components hold no entity ids and no copy of their own: they read them here.

export type Kind =
  | "light"
  | "cover"
  | "climate"
  | "plug"
  | "door"
  | "motion"
  | "temperature"
  | "alert"
  | "button"
  | "vacuum"
  | "person";

/**
 * The Home Assistant domain each kind's entity ids must have. The app derives
 * action names from the id (`light.turn_on`), so a kind on the wrong domain
 * would send the wrong action; home.test.ts checks every device against this.
 */
export const KIND_DOMAIN: Record<Kind, string> = {
  light: "light",
  cover: "cover",
  climate: "climate",
  plug: "switch",
  door: "binary_sensor",
  motion: "binary_sensor",
  temperature: "sensor",
  alert: "sensor",
  button: "event",
  vacuum: "vacuum",
  person: "person",
};

export interface Device {
  id: string;
  kind: Kind;
  label: string;
  /** A plug's power reading, if it has one. */
  power?: string;
}

/** Centimetres. Origin at the kitchen's inner north-west corner, x east, y south. */
export interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Room {
  id: string;
  /** Short name shown on the plan. */
  name: string;
  /** The room's name in plan.md's coordinate table. */
  plan: string;
  rects: Rect[];
  devices: Device[];
  /** Draw the name sideways (narrow rooms). */
  vertical?: boolean;
}

const r = (x0: number, x1: number, y0: number, y1: number): Rect => ({ x0, x1, y0, y1 });
const d = (id: string, kind: Kind, label: string, extra: Partial<Device> = {}): Device => ({
  id,
  kind,
  label,
  ...extra,
});

export const ALERT_SENSOR = "sensor.oref_alert";
/** The temperature in the one-line summary under the title. */
export const HOME_TEMPERATURE = "sensor.living_temperature";

export const rooms: Room[] = [
  {
    id: "living",
    name: "Living",
    plan: "living + kitchen",
    rects: [r(0, 605, 0, 386)],
    devices: [
      d("light.living_arc_lamp", "light", "Arc lamp"),
      d("light.living_mushroom_lamp", "light", "Mushroom lamp"),
      d("light.living_tv_backlight", "light", "TV backlight"),
      d("light.govee_floor_lamp", "light", "Floor lamp"),
      d("cover.living_curtain_left", "cover", "Left curtain"),
      d("cover.living_curtain_right", "cover", "Right curtain"),
      d("climate.living_ac", "climate", "Air conditioner"),
      d(HOME_TEMPERATURE, "temperature", "Temperature"),
      d("event.sofa_button", "button", "Sofa button"),
    ],
  },
  { id: "hall", name: "Hall", plan: "hall", rects: [r(-104, 605, 386, 496)], devices: [] },
  {
    id: "dining",
    name: "Dining",
    plan: "dining",
    rects: [r(302, 605, 496, 646)],
    devices: [d("light.dining_pendant", "light", "Pendant")],
  },
  {
    id: "entrance",
    name: "Entrance",
    plan: "entrance",
    rects: [r(318, 483, 646, 791)],
    devices: [
      d("light.entrance_ceiling", "light", "Ceiling light"),
      d("binary_sensor.entrance_motion", "motion", "Motion"),
      d("binary_sensor.front_door", "door", "Front door"),
      d("event.entrance_button", "button", "Entrance button"),
    ],
  },
  {
    id: "corridor",
    name: "Corridor",
    plan: "corridor",
    rects: [r(-104, -9, 114, 386)],
    vertical: true,
    devices: [
      d("light.corridor_ceiling", "light", "Ceiling light"),
      d("binary_sensor.corridor_motion", "motion", "Motion"),
    ],
  },
  {
    id: "master",
    name: "Master",
    plan: "master",
    rects: [r(-450, -175, -228, -35), r(-450, -9, -35, 114)],
    devices: [
      d("light.master_bedside_left", "light", "Bedside left"),
      d("light.master_bedside_right", "light", "Bedside right"),
      d("cover.master_curtain", "cover", "Curtain"),
      d("event.nightstand_button", "button", "Nightstand button"),
    ],
  },
  {
    id: "office",
    name: "Office",
    plan: "office",
    rects: [r(-450, -112, 346, 618)],
    devices: [
      d("light.office_ceiling", "light", "Ceiling light"),
      d("binary_sensor.office_motion", "motion", "Motion"),
      d("switch.office_desk", "plug", "Desk plug"),
    ],
  },
  {
    id: "guest",
    name: "Guest",
    plan: "guest / mamad",
    rects: [r(-72, 298, 516, 787)],
    devices: [d("light.guest_ceiling", "light", "Ceiling light")],
  },
  { id: "main_bath", name: "Bath", plan: "main bath", rects: [r(-380, -112, 134, 335)], devices: [] },
  { id: "ensuite", name: "En-suite", plan: "en-suite", rects: [r(-175, 46, -228, -45)], devices: [] },
  { id: "guest_wc", name: "WC", plan: "guest WC", rects: [r(490, 605, 656, 835)], devices: [] },
  {
    id: "balcony",
    name: "Balcony",
    plan: "balcony",
    rects: [r(71, 617, -256, -31)],
    devices: [d("binary_sensor.balcony_door", "door", "Balcony door")],
  },
];

/** Devices that belong to the home, not to one room on the plan. */
export const homeDevices: Device[] = [
  d(ALERT_SENSOR, "alert", "Home Front alerts"),
  d("vacuum.roborock", "vacuum", "Vacuum"),
  d("person.nadav", "person", "Nadav"),
  // The plan does not say which room the washing machine is in.
  d("switch.laundry_washer", "plug", "Washer", { power: "sensor.laundry_washer_power" }),
];

export const allDevices: Device[] = [...rooms.flatMap((room) => room.devices), ...homeDevices];

/** The device with this id. Throws on an unknown id, so a typo fails the tests instead of hiding a row. */
export function device(id: string): Device {
  const found = allDevices.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`home.ts has no device "${id}"`);
  return found;
}

/** The home-level facts listed next to the plan, in this order. */
export const statusDevices: Device[] = [
  "binary_sensor.front_door",
  "binary_sensor.balcony_door",
  "climate.living_ac",
  "vacuum.roborock",
  "switch.laundry_washer",
  ALERT_SENSOR,
  "person.nadav",
].map(device);

/** A switch that changes how the home behaves while it is on (`input_boolean.*`). */
export interface Mode {
  id: string;
  name: string;
  /** One line: what is different while it is on. */
  does: string;
}

export const GUEST_MODE = "input_boolean.guest_mode";
export const HOLIDAY_MODE = "input_boolean.holiday_mode";

const guestMode: Mode = {
  id: GUEST_MODE,
  name: "Guest mode",
  does: "Someone else is home: Away does nothing and the vacuum waits",
};

/** The switches at the top of the Routines screen. */
export const modes: Mode[] = [
  guestMode,
  { id: HOLIDAY_MODE, name: "Holiday mode", does: "Away for days: lamps come on in the evenings" },
];

export interface Scene {
  /** `script.scene_*` (run it) or, for Guest mode, an `input_boolean` (switch it). */
  id: string;
  name: string;
  /** One line: what it does when started from the app. */
  does: string;
  /** A switch that stays on, not a button. */
  toggle?: boolean;
  /** While this mode is on the scene does nothing (the hub's rule), so the app does not offer it. */
  pausedBy?: Mode;
}

export const AWAY = "script.scene_away";

// The nine scenes of plan.md section 4, in its order. What each one does is
// written in ha-config/packages/scenes.yaml; the app only starts them.
export const scenes: Scene[] = [
  {
    id: "script.scene_morning",
    name: "Morning",
    does: "Bedroom lamps on, curtains open, living room to soft daylight",
  },
  {
    id: "script.scene_evening",
    name: "Evening",
    does: "Lamps warm, TV backlight on, all curtains closed once it is dark",
  },
  { id: "script.scene_dinner", name: "Dinner", does: "Dining pendant 40%, living lamps 30%, TV light off" },
  { id: "script.scene_movie", name: "Movie", does: "Curtains closed, only the TV backlight and the arc lamp at 10%" },
  { id: "script.scene_focus", name: "Focus", does: "Office light cool and full, desk plug on" },
  {
    id: "script.scene_good_night",
    name: "Good night",
    does: "Everything off, bedroom curtain closed, bedside lamps for two minutes",
  },
  { id: AWAY, name: "Away", does: "Lights and AC off, vacuum runs if it has not today", pausedBy: guestMode },
  { id: "script.scene_welcome", name: "Welcome", does: "Entrance and hallway on, then Evening" },
  { ...guestMode, toggle: true },
];

export interface Routine {
  /** `automation.*`, defined in ha-config/packages. */
  id: string;
  name: string;
  /** One plain line: what it does and when. */
  does: string;
  /** Switching it off asks first. */
  safety?: boolean;
}

/** A time of day the routines use, changed on the Routines screen. */
export interface TimeSetting {
  /** `input_datetime.*` with a time only. */
  id: string;
  name: string;
  does: string;
}

export const WAKE_TIME = "input_datetime.wake_time";

// Every automation of plan.md section 4, grouped by where it happens. The
// logic is in ha-config/packages; the app only switches them on and off.
export interface RoutineGroup {
  place: string;
  routines: Routine[];
  /** The times these routines use, shown under them. */
  times?: TimeSetting[];
}

/** Sets the default times once; not a routine, so it has no switch. */
export const SETUP_AUTOMATIONS = ["automation.home_default_times"];

export const routineGroups: RoutineGroup[] = [
  {
    place: "Living room",
    routines: [
      { id: "automation.living_sunset", name: "Sunset", does: "Evening at sunset, when someone is home" },
      {
        id: "automation.living_curtains_at_dusk",
        name: "Curtains at dusk",
        does: "All curtains close 30 minutes after sunset",
      },
      {
        id: "automation.living_sofa_button",
        name: "Sofa button",
        does: "Press: Movie. Twice: Dinner. Hold: all lights off",
      },
      {
        id: "automation.living_too_warm",
        name: "Too warm",
        does: "Above 27° with someone home and the balcony door closed: the AC cools to 24°",
      },
    ],
  },
  {
    place: "Bedroom",
    routines: [
      {
        id: "automation.master_wake_up",
        name: "Wake up",
        does: "Morning at your wake time, fading up over 15 minutes. Curtain opens Sunday to Thursday",
      },
      {
        id: "automation.master_nightstand_button",
        name: "Nightstand button",
        does: "Press: Good night. Twice: reading light. Hold: all lights off",
      },
    ],
  },
  {
    place: "Corridor and entrance",
    routines: [
      {
        id: "automation.corridor_night_path",
        name: "Night path",
        does: "Corridor motion at night: light at 10%, off two minutes later",
      },
      { id: "automation.entrance_button", name: "Entrance button", does: "Press: Away. Hold: all lights off" },
      {
        id: "automation.entrance_welcome",
        name: "Welcome",
        does: "Front door opens after dark and nobody was home: Welcome",
      },
    ],
    times: [{ id: "input_datetime.home_night_start", name: "Night starts", does: "Night lasts until sunrise" }],
  },
  {
    place: "Office",
    routines: [
      {
        id: "automation.office_motion_focus",
        name: "Focus on motion",
        does: "Motion during work hours with someone home, Sunday to Thursday: Focus",
      },
      {
        id: "automation.office_idle_off",
        name: "Idle off",
        does: "15 minutes without motion: light and desk plug off",
      },
    ],
    times: [
      { id: "input_datetime.office_work_start", name: "Work starts", does: "Work hours, Sunday to Thursday" },
      { id: "input_datetime.office_work_end", name: "Work ends", does: "Work hours, Sunday to Thursday" },
    ],
  },
  {
    place: "Mamad",
    routines: [
      {
        id: "automation.guest_shelter_alert",
        name: "Home Front alert",
        does: "Alert: mamad and corridor lights full, and a message. Early warning: a message",
        safety: true,
      },
    ],
  },
  {
    place: "Balcony",
    routines: [
      {
        id: "automation.balcony_door_pauses_ac",
        name: "Door pauses the AC",
        does: "Door open 5 minutes with the AC on: it pauses until the door closes",
      },
      {
        id: "automation.balcony_watering_reminder",
        name: "Watering reminder",
        does: "Every three days, unless it rained in the last day",
      },
    ],
    times: [
      { id: "input_datetime.balcony_watering_time", name: "Reminder time", does: "When the watering reminder comes" },
    ],
  },
  {
    place: "Chores",
    routines: [
      { id: "automation.laundry_done", name: "Laundry done", does: "A message when the washer finishes" },
      {
        id: "automation.vacuum_needs_attention",
        name: "Vacuum needs you",
        does: "A message when the vacuum stops with a problem",
      },
    ],
  },
  {
    place: "Whole home",
    routines: [
      {
        id: "automation.home_away",
        name: "Leaving home",
        does: "Away once your phone has been away for 3 minutes, unless Guest mode is on",
      },
      {
        id: "automation.home_holiday_lights",
        name: "Holiday lights",
        does: "In Holiday mode, lamps come on after sunset and go off late, at varied times",
      },
    ],
    times: [
      {
        id: "input_datetime.home_holiday_lights_off",
        name: "Holiday lights off",
        does: "They go off within the hour after this",
      },
    ],
  },
];

export const routines: Routine[] = routineGroups.flatMap((group) => group.routines);

/** The one time that belongs to no group: it sits at the top of the Routines screen. */
export const wakeTime: TimeSetting = {
  id: WAKE_TIME,
  name: "Wake time",
  does: "The bedroom starts to fade up 15 minutes before",
};

export const times: TimeSetting[] = [wakeTime, ...routineGroups.flatMap((group) => group.times ?? [])];

/** The room the Home Front alert routine lights up (the shelter): a room id. */
export const SHELTER_ROOM = "guest";

export interface DoorMark {
  id: string;
  /** Hinge end of the closed door, in plan centimetres. */
  hinge: [number, number];
  /** Other end of the closed door. */
  end: [number, number];
  /** Degrees the leaf swings when open (positive = clockwise on screen). */
  swing: number;
}

// Door positions are NOT in plan.md, only the rooms are. These put each door
// roughly in the middle of the wall it must be on; correct them once measured.
export const doorMarks: DoorMark[] = [
  { id: "binary_sensor.front_door", hinge: [360, 796], end: [445, 796], swing: -65 },
  { id: "binary_sensor.balcony_door", hinge: [290, -15], end: [390, -15], swing: 65 },
];
