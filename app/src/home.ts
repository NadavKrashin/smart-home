// The apartment: rooms, their floor plan rectangles and the devices in them.
//
// Everything here comes from docs/plan.md (floor plan coordinates, naming
// convention and scenes). home.test.ts fails if this file and the plan disagree, so a
// change starts in the plan, not here.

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

export interface Device {
  id: string;
  kind: Kind;
  label: string;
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
const d = (id: string, kind: Kind, label: string): Device => ({ id, kind, label });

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
      d("sensor.living_temperature", "temperature", "Temperature"),
      d("switch.living_arc_plug", "plug", "Arc lamp plug"),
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
  d("sensor.oref_alert", "alert", "Home Front alerts"),
  d("vacuum.roborock", "vacuum", "Vacuum"),
  d("person.nadav", "person", "Nadav"),
  // The plan does not say which room the washing machine is in.
  d("switch.laundry_washer", "plug", "Washer"),
];

export const allDevices: Device[] = [...rooms.flatMap((room) => room.devices), ...homeDevices];

export interface Scene {
  /** `script.scene_*` (run it) or, for Guest mode, an `input_boolean` (switch it). */
  id: string;
  name: string;
  /** One line: what it does when started from the app. */
  does: string;
  /** A switch that stays on, not a button. */
  toggle?: boolean;
}

export const GUEST_MODE = "input_boolean.guest_mode";
export const AWAY = "script.scene_away";

// The nine scenes of plan.md section 4, in its order. What each one does is
// written in ha-config/packages/scenes.yaml; the app only starts them.
export const scenes: Scene[] = [
  { id: "script.scene_morning", name: "Morning", does: "Bedroom lamps on, curtains open, living room to soft daylight" },
  { id: "script.scene_evening", name: "Evening", does: "Lamps warm, TV backlight on, curtains closed once it is dark" },
  { id: "script.scene_dinner", name: "Dinner", does: "Dining pendant 40%, living lamps 30%, TV light off" },
  { id: "script.scene_movie", name: "Movie", does: "Curtains closed, only the TV backlight and the arc lamp at 10%" },
  { id: "script.scene_focus", name: "Focus", does: "Office light cool and full, desk plug on" },
  { id: "script.scene_good_night", name: "Good night", does: "Everything off, bedside lamps for two minutes" },
  { id: AWAY, name: "Away", does: "Lights and AC off, vacuum runs if it has not today" },
  { id: "script.scene_welcome", name: "Welcome", does: "Entrance and hallway on, then Evening" },
  { id: GUEST_MODE, name: "Guest mode", does: "While on, Away does nothing and the vacuum waits", toggle: true },
];

/** The room the Home Front alert routine lights up (the shelter). */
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
