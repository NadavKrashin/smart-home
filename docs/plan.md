# Smart home plan: NEXT TLV C2

Source of truth for this repo. It is kept in step with the "Smart home plan"
doc (https://claude.ai/artifact/EhMyaCZMwyKSkS4XMH3a51): a change made in one
is copied to the other. Shopping prices live in the shopping sheet and are left
out here. The entity lists under "Entities the config defines" (section 5) are
build detail that only this file carries.

## 1. Goal

One hub runs the whole apartment: Home Assistant on the owner's Mac mini.
Lights, curtains, plugs, sensors and a robot vacuum connect to it. A custom
control app (this repo) sits on top, and Siri reaches the same devices through
Apple Home. A "Talk to your home" chat box, powered by Claude, handles anything
the buttons and scenes don't cover. Nothing needs rewiring: every device is a
bulb, a plug, a clip-on motor or a stick-on battery sensor.

- Household: one person; his girlfriend stays sometimes (hence Guest mode).
- Phone: iPhone + Siri.
- Priorities: day 1 = lighting, scenes, chores. Day 2 = climate, hot water, security.
- Style constraint that affects the app and scenes: warm white light only, no
  coloured light effects. The UI should feel calm: matte, dark, minimal.

## 2. Architecture

```
 Apple Home + Siri          Control app (this repo)        Remote access
 iPhone, HomePod mini       iPhone + iPad PWA              Tailscale
        |  HomeKit Bridge          |  WebSocket API              |  VPN
        +--------------------------+-----------------------------+
                                   |
        Mac mini: Home Assistant OS in a virtual machine (24/7)
        scenes, automations, presence, notifications
        config as code from this repo
                                   |
   +-----------------+-------------+-------------+------------------+
   Wi-Fi (local)     Zigbee (local)   SwitchBot Hub 2       Cloud-linked
   WiZ bulbs         SLZB-06 on       (Matter over Wi-Fi)   Roborock vacuum
   Switcher plugs    Ethernet         curtain motors x3     Home Front alerts
   Govee floor lamp  motion x3        living-room AC (IR)   iPhone presence
   + TV backlight    door x2          temp + humidity
                     buttons x3                             Claude (chat box)
                     leak x2 (day 2)
```

Lights, plugs, sensors, buttons, curtains and the AC are controlled locally and
keep working when the internet is down. Only the vacuum, the alert feed and the
Talk to your home chat box need the internet.

### Hub

- Home Assistant OS in a VM on the Mac mini, per the official macOS guide
  (https://www.home-assistant.io/installation/macos/): VirtualBox, bridged
  network adapter, at least 2 GB RAM and 2 CPUs, UEFI on. Apple silicon uses
  the `generic-aarch64` image, Intel the `ova` image. UTM is the fallback.
- The Mac mini is Apple silicon (owner, 3 Dec 2026): the `generic-aarch64` image.
- Add-ons: SSH (used by `make deploy`), HACS, Tailscale.

### Claude (Talk to your home)

Home Assistant's official Anthropic integration adds Claude as a conversation
agent. With Assist control on, it can act only on the devices exposed to
Assist. It needs the internet and an Anthropic API key; the key is stored in
Home Assistant, never in the app. It is paid per use: a typical command costs
roughly 1 to 3 US cents on Claude Opus 5.5. Buttons, scenes and automations
stay local and never go through it.

### Integrations

| Devices | Integration | Notes |
| --- | --- | --- |
| WiZ / Philips Smart LED bulbs | `wiz` (core) | Local. "Allow local communication" must be on in the WiZ app |
| Switcher Smart Plug, Breeze AC controller, Touch boiler switch | `switcher_kis` (core) | Local push. Plugs report power |
| Govee floor lamp, Govee TV backlight T2 | `govee_light_local` (core) | Needs LAN control enabled per device in the Govee app; not every model supports it |
| Zigbee sensors and buttons | ZHA via SMLIGHT SLZB-06 over Ethernet (network coordinator, no USB passthrough into the VM) | Zigbee2MQTT also possible |
| SwitchBot Curtain 3 x3, living-room AC via IR | Matter (SwitchBot Hub 2 as Matter bridge) | Hub 2 bridges up to 8 Matter devices. IR AC over Matter: on/off, cool, warm, set temperature. Curtains over Matter: open/close |
| Roborock Qrevo Edge 5V1 | `roborock` (core) | Local commands, but needs Roborock's cloud; blocks local control when offline. Maps and routines come from the cloud |
| Home Front Command alerts | `oref_alert` (HACS, github.com/amitfin/oref_alert) | `sensor.oref_alert` state: ok / pre_alert / alert, for the home location |
| Adaptive lighting | Adaptive Lighting (HACS) | |
| Siri / Apple Home | `homekit` (HomeKit Bridge, core) | Expose chosen scenes and devices only |
| Presence, push notifications | Home Assistant Companion app on iPhone | |
| Talk to your home | `anthropic` (core) | Set up in the UI (config entry): API key from the Claude Console, model `claude-opus-5-5`, Assist control on. Needs the internet |

## 3. Devices (day 1)

| Device | Qty | Where |
| --- | --- | --- |
| Philips Smart LED A60 E27 (WiZ), tunable white 2200–6500K | 9 | Arc lamp; 3 Lucide FUNGO mushroom lamps (1 living, 2 master bedside); Zohar House dining pendant; 4 ceiling lights. All E27 |
| SwitchBot Curtain 3 (rod) | 3 | Living room (2), master bedroom (1) |
| SwitchBot Hub 2 | 1 | Living room, in sight of the AC |
| Govee TV backlight T2 | 1 | Living room |
| Govee floor lamp (owned) | 1 | Living room |
| Roborock Qrevo Edge 5V1 | 1 | |
| Switcher Smart Plug | 2 | Washing machine, office desk |
| SMLIGHT SLZB-06 Zigbee coordinator | 1 | Next to the router, Ethernet |
| Zigbee motion sensor | 3 | Corridor, entrance, office |
| Zigbee door/window sensor | 2 | Front door, balcony door |
| Zigbee button | 3 | Nightstand, entrance, sofa side table |
| NFC stickers | set | Nightstand (Good night) |
| HomePod mini (owned) | 1 | Living room; hands-free Siri, Apple Home hub + announcements |
| iPad (owned) | 1 | Control screen for the app, on a desk or shelf (not wall mounted) |

The under-bed, bathroom and kitchen under-cabinet lights are battery motion
lights from Max Stock: standalone, no hub, no entities.

### Day 2 (not bought yet)

- Switcher Breeze x2: master and office split ACs.
- Boiler: SwitchBot Bot pressing the existing switch (on/off only), or Switcher
  Touch V3 replacing the switch (needs an electrician).
- Zigbee leak sensors x2: under the kitchen sink, behind the washer.
- Indoor camera with RTSP/ONVIF (e.g. Tapo C200): entrance, records only in Away.
- Possibly a third Breeze if the mamad has its own AC.

## 4. Behaviour

### Scenes

Each scene runs from the app, Siri, a button or an iPhone automation. Lights
stay warm white.

| Scene | Trigger | Effect |
| --- | --- | --- |
| Morning | Wake time (set in the app) or "Hey Siri, good morning" | Bedroom bulbs fade up over 15 min before wake time, living-room curtains open (the bedroom curtain too on workdays), living room to soft daylight |
| Evening | Sunset, when someone is home | Lamps on at 2700K, TV backlight warm, all curtains close 30 min after sunset |
| Dinner | App, or sofa button double press | Dining pendant 40%, living lamps 30%, TV light off |
| Movie | "Hey Siri, movie time", or sofa button single press | Curtains close, all off except TV backlight and arc lamp at 10% |
| Focus | Office motion during work hours, or the app | Office light 4000K full, desk plug on |
| Good night | Nightstand button, NFC tag, or iPhone Sleep focus | All off, bedroom curtain closes, both bedside lamps 10% for 2 min then off. If balcony door open or AC on: one notification |
| Away | The phone has been away from home for 3 minutes, or entrance button | All lights and AC off, vacuum starts if it hasn't run today, notify if a door is open |
| Welcome | Front door opens after sunset when nobody was home | Entrance and corridor lights on, then Evening |
| Guest mode | Toggle in the app | While on, Away does nothing and the vacuum waits |

### Automations, room by room

- Living room: Adaptive Lighting through the day. Sofa button: 1 press Movie,
  2 presses Dinner, hold all lights off. AC: if someone is home, the balcony
  door is closed and the room passes 27°C, cool to 24°C; off when everyone
  leaves (Away).
- Corridor and entrance: at night (from "Night starts" until sunrise), corridor
  motion brings the corridor light to 10%; it goes off two minutes after the
  motion stops. Entrance button: press Away, hold all lights off.
- Master bedroom: nightstand button: press Good night, 2 presses reading light
  (both bedside lamps, 40%), hold all lights off. The curtain opens at wake
  time on workdays and stays closed on weekends; it closes at dusk with the
  living-room curtains, and with Good night.
- Office: when someone is home, motion during work hours (workdays, "Work
  starts" to "Work ends") starts Focus; 15 min without motion turns the light
  and desk plug off.
- Guest room (mamad / shelter): on `sensor.oref_alert` = alert: mamad and
  corridor lights full, TV pauses (only if the TV has an integration), HomePod
  announcement. pre_alert: push notification.
- Kitchen and laundry: washer plug power drops after a run → "Laundry's done" push + HomePod.
- Balcony: balcony door open 5 min while AC on → AC pauses until the door
  closes. Olive-tree watering reminder every three days at the reminder time,
  skipped if it is raining or rained in the last 24 hours.
- Vacuum: runs when away; single-room cleaning from the app; notify when bin or
  water tank needs attention.

### Details agreed with the owner (3 Dec 2026)

- Workdays: Sunday to Thursday.
- Every time of day the routines use can be changed in the app. Defaults:
  wake time 07:00, work 09:00 to 18:00, night from 23:00, watering reminder at
  18:00, holiday lights off from 22:30.
- Someone home: Nadav's phone is home, or its place is not known (the phone is
  not set up yet, or its tracker is lost), or Guest mode is on. Only a known
  "away" means nobody is home.
- Leaving: Away runs once the phone has been away for 3 minutes, so a location
  blip does not switch everything off.
- Every button's hold: all lights off; the AC and plugs stay as they are.
- Balcony door pausing the AC: the AC comes back on when the door closes, if
  nobody changed it meanwhile and someone is home.
- Laundry done: below 3 W for three minutes after a run above 10 W.
- HomePod announcements and pausing the TV are added once those devices are paired.
- No house-mode helper.
- Automations, scripts and scenes made in the Home Assistant UI keep working
  next to the ones in git; deploy never overwrites them.

### Extras

- Leaving check: one view of what's still on or open, with a fix-all button.
- Holiday mode: lamps turn on/off in the evening at varied times.
- Siri phrases: good morning, movie time, dinner, good night, I'm leaving,
  start the vacuum, is the balcony door open?
- Energy: monthly usage per plug.

### Household supplies (milestone 7)

One question before each grocery order: if this is skipped now, will it run out
before the delivery after this one?

- Each product gets one of three answers, with the reason: **buy**, **check**
  (one tap: plenty, low or out) or **skip**. At most three questions per order.
  If something runs out before the delivery even arrives, a small top-up is
  listed apart.
- Buy only what is certainly needed. When it depends on something nobody can
  see (a bag that was delivered but is not on the shelf), ask.
- One source sets each quantity. Where there is a scale, a delivery never adds
  to it, so a late or duplicate invoice cannot count twice. A spare in its own
  slot is bought once when it leaves the slot. A product known only from
  receipts is never bought without asking.
- Two days of buffer. Until the following delivery is known: 14 days for what
  keeps, 7 for fresh food.
- It never places an order and never picks a paid substitute.
- The service that keeps the list runs on the Mac mini, next to the hub. The app
  still talks only to Home Assistant, and the home keeps working without the
  service. It is never exposed to Assist.
- Receipts and photos stay out of git.

## 5. The control app: build brief

Home Assistant does the device work; the app is a calm, fast front end shaped
around this apartment rather than a generic dashboard.

### What gets built

One git repo (`smart-home`) with three parts:

1. `ha-config/`: Home Assistant configuration as code. YAML packages for
   helpers (guest mode, holiday mode, the times), scenes, scripts,
   automations, Adaptive Lighting and the HomeKit Bridge filter. Device pairing
   stays in the Home Assistant UI; everything that is logic lives in git.
2. `app/`: the control app. A single-page PWA in TypeScript (Vite + Preact),
   no backend of its own. Served by Home Assistant from `/config/www/home/`,
   so it lives at `http://<hub>:8123/local/home/index.html` on the same origin, and talks
   to the WebSocket API through `home-assistant-js-websocket`. Login uses
   Home Assistant's own OAuth flow; the iPad gets its own non-admin user.
3. `supplies/`: the household supplies list (milestone 7), in Python without
   dependencies.

### Screens

- Home: the floor plan as SVG from the coordinates below. Rooms glow when their
  lights are on; doors, AC, vacuum and alerts show as small status marks. Scene
  buttons on top.
- Room sheet: lights (on, brightness, warmth), curtains, AC (mode, temperature),
  sensors (temperature, last motion), plugs (on, watts).
- Scenes: large buttons for the nine scenes.
- Routines: every routine as a toggle with a one-line description, a picker
  for each time the routines use, and the guest and holiday switches.
- Vacuum: start, pause, dock, clean one room.
- Leaving check: what is still on or open, one button to fix it all.
- Talk to your home: a chat box on the Home screen, on the iPad and the iPhone.
  You type a request, or say it with the keyboard's dictation mic, such as
  "make it cosy for a movie but leave the kitchen on". The app sends the text to
  Home Assistant's `conversation/process` WebSocket command with the Claude
  agent's `agent_id`, then shows Claude's reply and which devices changed. It
  covers what the fixed scenes don't and never replaces them. If the internet
  or Claude is down, it says so in one line and the rest of the app keeps
  working. The app never holds the API key.
- Setup: every entity the config expects, greyed out until it exists in Home
  Assistant, so the app doubles as the install checklist.

### Naming convention

Entity ids are `<domain>.<room>_<thing>`, set when each device is paired.
`home` stands for the whole apartment and `laundry` for the washing machine's
corner. A few names are fixed exceptions with no room: the Govee floor lamp,
the front door, the three buttons and the vacuum.

- Lights: `light.living_arc_lamp`, `light.living_mushroom_lamp`,
  `light.living_tv_backlight`, `light.govee_floor_lamp`, `light.dining_pendant`,
  `light.corridor_ceiling`, `light.entrance_ceiling`,
  `light.master_bedside_left`, `light.master_bedside_right`,
  `light.office_ceiling`, `light.guest_ceiling`
- Covers and climate: `cover.living_curtain_left`, `cover.living_curtain_right`,
  `cover.master_curtain`, `climate.living_ac`
- Plugs: `switch.laundry_washer`, `switch.office_desk`, and the washer plug's
  power reading `sensor.laundry_washer_power`
- Sensors: `binary_sensor.front_door`, `binary_sensor.balcony_door`,
  `binary_sensor.corridor_motion`, `binary_sensor.entrance_motion`,
  `binary_sensor.office_motion`, `sensor.living_temperature`, `sensor.oref_alert`
- Buttons: `event.sofa_button`, `event.nightstand_button`, `event.entrance_button`
- Other: `vacuum.roborock`, `person.nadav`

#### Entities the config defines

These are not paired devices: the YAML in `ha-config/` creates them, so their
ids are fixed there.

- Scenes, one script each: `script.scene_morning`, `script.scene_evening`,
  `script.scene_dinner`, `script.scene_movie`, `script.scene_focus`,
  `script.scene_good_night`, `script.scene_away`, `script.scene_welcome`. Guest
  mode, the ninth scene, is the switch `input_boolean.guest_mode`.
- Modes: `input_boolean.guest_mode`, `input_boolean.holiday_mode`
- Messages: `script.notify_nadav`, the one place that decides how a message
  reaches the phone.
- Vacuum: `sensor.vacuum_last_run`, when it last started cleaning (Away reads it).
- All lights off (every button's hold): `script.home_lights_off`
- Reading light (the nightstand button's two presses): `script.master_reading_light`
- Sets of devices, each listed once and used by the scenes and routines:
  `group.home_lights` (every light above), `group.living_lamps`,
  `group.master_bedside_lamps`, `group.living_curtains`, `group.home_curtains`
  (all three curtains), and
  `group.home_timed_scenes` (the scenes that keep running: a fade or a timer)
- Times, set on the Routines screen: `input_datetime.wake_time`,
  `input_datetime.office_work_start`,
  `input_datetime.office_work_end`, `input_datetime.home_night_start`,
  `input_datetime.balcony_watering_time`, `input_datetime.home_holiday_lights_off`.
  Their defaults are set once by `automation.home_default_times`.
- Time windows and presence: `binary_sensor.home_workday` (Sunday to Thursday),
  `binary_sensor.office_work_hours` (workdays, "Work starts" to "Work ends"),
  `binary_sensor.home_night` ("Night starts" to sunrise),
  `binary_sensor.home_occupied` (someone home, as defined in section 4)
- Laundry: `binary_sensor.laundry_washer_running`
- Balcony: `sensor.balcony_last_rain`
- Routines, one automation each (a toggle in the app):
  `automation.master_wake_up`, `automation.living_sunset`,
  `automation.living_curtains_at_dusk`, `automation.living_sofa_button`,
  `automation.living_too_warm`, `automation.balcony_door_pauses_ac`,
  `automation.balcony_watering_reminder`, `automation.corridor_night_path`,
  `automation.entrance_button`, `automation.entrance_welcome`,
  `automation.master_nightstand_button`, `automation.office_motion_focus`,
  `automation.office_idle_off`, `automation.guest_shelter_alert`,
  `automation.laundry_done`, `automation.vacuum_needs_attention`,
  `automation.home_away`, `automation.home_holiday_lights`

#### Entities from integrations set up in the UI

- Weather: `weather.forecast_home`, created with the home by the Met.no
  integration. The watering reminder reads it.

### Floor plan coordinates

In cm, origin at the kitchen's inner north-west corner, x to the east, y to the
south. Rectangles are [x0,x1]×[y0,y1].

| Room | Rectangle(s) |
| --- | --- |
| living + kitchen | [0,605]×[0,386] |
| hall | [-104,605]×[386,496] |
| dining | [302,605]×[496,646] |
| entrance | [318,483]×[646,791] |
| corridor | [-104,-9]×[114,386] |
| master | [-450,-175]×[-228,-35] and [-450,-9]×[-35,114] |
| office | [-450,-112]×[346,618] |
| guest / mamad | [-72,298]×[516,787] |
| main bath | [-380,-112]×[134,335] |
| en-suite | [-175,46]×[-228,-45] |
| guest WC | [490,605]×[656,835] |
| balcony | [71,617]×[-256,-31] |

### Milestones

1. Repo and test bench: a Home Assistant container on the laptop with template
   and demo entities named exactly as above, so the app and the automations are
   built and tested before any device arrives. CI runs yamllint and Home
   Assistant's config check on every push.
2. Read-only dashboard: connect, log in, floor plan with live states.
3. Control: lights, curtains, AC, plugs and scenes from the app.
4. Routines as code: all section 4 automations as YAML packages, each with a
   toggle in the app.
5. Deploy and iPad: `make deploy` checks the config on the hub, copies
   `ha-config/` and the built app over the SSH add-on, then reloads. Installed
   to the iPhone and iPad home screens; on the iPad, Guided Access keeps it in
   the app.
6. Talk to your home: add the Anthropic integration in the Home Assistant UI
   with an API key from the Claude Console, choose model `claude-opus-5-5`, and
   turn on Assist control. Expose only lights, curtains, the AC, plugs, the
   vacuum and scenes, and leave out the alert sensor and anything
   safety-related. Give the agent short instructions: warm white light only,
   never coloured light, and ask before turning everything off. Then build the
   chat box. On the test bench, use a separate API key with a low monthly spend
   limit.
7. Household supplies (section 4), one step at a time; a step starts only if the
   one before it proved useful:
   1. The decision engine, and a replay of past orders with made-up receipts.
      No hub, account or hardware.
   2. The Mac mini service, its connection to Home Assistant and a Supplies
      screen, on the test bench. Its entity ids join the naming convention then.
      To solve there: a rejected correction must reach the app as a failure
      (`rest_command` only logs it, and `script.turn_on` does not wait); a
      certificate Home Assistant trusts; the list within the 16 KB of
      attributes the history keeps; the last list stays visible, marked as
      old, while the service is down.
   3. One real shop's final invoices.
   4. One scale. Washing-machine runs join the detergent estimate here.
   5. Cameras, only where a scale or a switch cannot answer.

   Anything live waits for milestone 5.
8. Polish: vacuum rooms, leaving check, energy view.

## 6. Risks that affect the code

- Mac mini restarts (macOS updates): the app must reconnect cleanly and show a
  clear "hub offline" state.
- Internet down: vacuum and oref_alert unavailable; the app shows them as
  unavailable, not broken.
- Internet or Claude down: the chat box says so in one line; the rest of the
  app keeps working. Buttons, scenes and automations never depend on Claude.
- A smart bulb's wall switch turned off: the light goes `unavailable`; show it
  as such in room sheets and the leaving check.
- Community integrations (oref_alert, Adaptive Lighting) can break after
  updates: pin versions; the app shows the alert integration's status.
- TV pause in the alert routine only if the TV has an integration; make that
  step optional.
