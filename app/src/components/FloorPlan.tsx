// The apartment as SVG, drawn from the rectangles in home.ts (centimetres).
// Rooms warm up when their lights are on; doors, motion, the AC and the
// shelter alert show as small marks.

import { entities } from "../hass";
import { ALERT_SENSOR, type DoorMark, doorMarks, type Rect, type Room, rooms, SHELTER_ROOM } from "../home";
import { climateBadge, degrees, isGone, type RoomLight, roomFill, roomHalo, roomLabel, roomLight } from "../model";

// The plan is drawn in centimetres (see home.ts), so these are centimetres too.
/** Empty margin around the apartment. */
const PAD = 36;
/** How far a room's name moves up, and its temperature down, when it shows both. */
const NAME_RISE = 20;
const SUB_DROP = 24;
/** The motion dot: its radius, and how far above the room's centre it sits. */
const MOTION_RADIUS = 7;
const MOTION_RISE = 42;
/** How soft the glow around a lit room is. */
const HALO_BLUR = 26;

const all = rooms.flatMap((room) => room.rects);
const minX = Math.min(...all.map((rect) => rect.x0)) - PAD;
const minY = Math.min(...all.map((rect) => rect.y0)) - PAD;
const width = Math.max(...all.map((rect) => rect.x1)) + PAD - minX;
const height = Math.max(...all.map((rect) => rect.y1)) + PAD - minY;

const area = (rect: Rect) => (rect.x1 - rect.x0) * (rect.y1 - rect.y0);

/** One path for all of a room's rectangles, so an L-shaped room has no seam. */
const outline = (room: Room) =>
  room.rects.map((rect) => `M${rect.x0} ${rect.y0}H${rect.x1}V${rect.y1}H${rect.x0}Z`).join("");

/** Labels sit in the middle of the room's biggest rectangle. */
function labelPoint(room: Room): [number, number] {
  const biggest = room.rects.reduce((a, b) => (area(b) > area(a) ? b : a));
  return [(biggest.x0 + biggest.x1) / 2, (biggest.y0 + biggest.y1) / 2];
}

const hasDetails = (room: Room) => room.devices.length > 0;

function Door({ mark }: { mark: DoorMark }) {
  const entity = entities.value[mark.id];
  const open = entity?.state === "on";
  const [hx, hy] = mark.hinge;
  return (
    <line
      class="door"
      data-door={mark.id}
      data-open={open}
      data-gone={isGone(entity)}
      x1={hx}
      y1={hy}
      x2={mark.end[0]}
      y2={mark.end[1]}
      style={{ transformOrigin: `${hx}px ${hy}px`, transform: `rotate(${open ? mark.swing : 0}deg)` }}
    />
  );
}

function RoomShape({ room, light, onSelect }: { room: Room; light: RoomLight; onSelect: (room: Room) => void }) {
  const states = entities.value;
  const [x, y] = labelPoint(room);
  const interactive = hasDetails(room);

  const motion = room.devices.some((device) => device.kind === "motion" && states[device.id]?.state === "on");
  const temperatureDevice = room.devices.find((device) => device.kind === "temperature");
  const temperature = temperatureDevice ? degrees(states[temperatureDevice.id]?.state) : null;
  const climateDevice = room.devices.find((device) => device.kind === "climate");
  const climate = climateBadge(climateDevice ? states[climateDevice.id] : undefined);
  const alert = room.id === SHELTER_ROOM && states[ALERT_SENSOR]?.state === "alert";

  const select = () => onSelect(room);
  const handlers = interactive
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-label": roomLabel(room, light),
        onClick: select,
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            select();
          }
        },
      }
    : {};

  return (
    <g
      class="room"
      data-room={room.id}
      data-lit={light.on > 0}
      data-quiet={!interactive}
      data-alert={alert}
      {...handlers}
    >
      <path class="room-shape" d={outline(room)} style={{ fill: roomFill(light) }} />
      <g transform={room.vertical ? `rotate(-90 ${x} ${y})` : undefined}>
        <text class="room-name" x={x} y={temperature ? y - NAME_RISE : y}>
          {room.name}
        </text>
        {motion && (
          <circle class="motion" cx={x} cy={y - MOTION_RISE - (temperature ? NAME_RISE : 0)} r={MOTION_RADIUS} />
        )}
        {temperature && (
          <text class="room-sub" x={x} y={y + SUB_DROP}>
            {temperature}
            {climate && (
              <tspan class="climate" data-mode={climate.mode}>
                {`  ${climate.text}`}
              </tspan>
            )}
          </text>
        )}
      </g>
    </g>
  );
}

export function FloorPlan({ onSelect }: { onSelect: (room: Room) => void }) {
  const states = entities.value;
  const lit = rooms.map((room) => ({ room, light: roomLight(room, states) }));
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG cannot be a fieldset; the role groups the rooms under one name
    <svg class="plan" viewBox={`${minX} ${minY} ${width} ${height}`} role="group" aria-label="Floor plan">
      <defs>
        <filter id="halo" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation={HALO_BLUR} />
        </filter>
      </defs>
      {/* Soft light spilling around lit rooms, drawn underneath them. */}
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a <g> without tabindex cannot take focus; the rule is mistaken here */}
      <g filter="url(#halo)" aria-hidden="true">
        {lit.map(({ room, light }) => (
          <path key={room.id} class="halo" d={outline(room)} style={roomHalo(light)} />
        ))}
      </g>
      {lit.map(({ room, light }) => (
        <RoomShape key={room.id} room={room} light={light} onSelect={onSelect} />
      ))}
      {doorMarks.map((mark) => (
        <Door key={mark.id} mark={mark} />
      ))}
    </svg>
  );
}
