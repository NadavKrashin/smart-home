// The apartment as SVG, drawn from the rectangles in home.ts (centimetres).
// Rooms warm up when their lights are on; doors, motion, the AC and the
// shelter alert show as small marks.

import { entities } from "../hass";
import { type DoorMark, doorMarks, type Rect, type Room, rooms, SHELTER_ROOM } from "../home";
import { css, degrees, roomFill, roomLight, tint } from "../model";

const PAD = 36;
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
      data-gone={!entity || entity.state === "unavailable"}
      x1={hx}
      y1={hy}
      x2={mark.end[0]}
      y2={mark.end[1]}
      style={{ transformOrigin: `${hx}px ${hy}px`, transform: `rotate(${open ? mark.swing : 0}deg)` }}
    />
  );
}

function RoomShape({ room, onSelect }: { room: Room; onSelect: (room: Room) => void }) {
  const states = entities.value;
  const light = roomLight(room, states);
  const [x, y] = labelPoint(room);
  const interactive = hasDetails(room);

  const motion = room.devices.some((device) => device.kind === "motion" && states[device.id]?.state === "on");
  const temperatureDevice = room.devices.find((device) => device.kind === "temperature");
  const temperature = temperatureDevice ? degrees(states[temperatureDevice.id]?.state) : null;
  const climateDevice = room.devices.find((device) => device.kind === "climate");
  const climate = climateDevice ? states[climateDevice.id] : undefined;
  const climateOn = climate !== undefined && !["off", "unavailable", "unknown"].includes(climate.state);
  const alert = room.id === SHELTER_ROOM && states["sensor.oref_alert"]?.state === "alert";

  const select = () => onSelect(room);
  const handlers = interactive
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-label": `${room.name}, ${light.on ? `${light.on} lights on` : "lights off"}`,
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
        <text class="room-name" x={x} y={temperature ? y - 20 : y}>
          {room.name}
        </text>
        {motion && <circle class="motion" cx={x} cy={y - (temperature ? 62 : 42)} r={7} />}
        {temperature && (
          <text class="room-sub" x={x} y={y + 24}>
            {temperature}
            {climateOn && (
              <tspan class="climate" data-mode={climate.state}>
                {`  ${climate.state} ${degrees(climate.attributes.temperature) ?? ""}`}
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
  return (
    <svg class="plan" viewBox={`${minX} ${minY} ${width} ${height}`} role="group" aria-label="Floor plan">
      <defs>
        <filter id="halo" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="26" />
        </filter>
      </defs>
      {/* Soft light spilling around lit rooms, drawn underneath them. */}
      <g filter="url(#halo)" aria-hidden="true">
        {rooms.map((room) => {
          const light = roomLight(room, states);
          return (
            <path
              key={room.id}
              class="halo"
              d={outline(room)}
              style={{ fill: css(tint(light.kelvin)), opacity: light.on ? 0.18 + 0.3 * light.level : 0 }}
            />
          );
        })}
      </g>
      {rooms.map((room) => (
        <RoomShape key={room.id} room={room} onSelect={onSelect} />
      ))}
      {doorMarks.map((mark) => (
        <Door key={mark.id} mark={mark} />
      ))}
    </svg>
  );
}
