// Scene buttons: a compact row on the Home screen and large ones on the
// Scenes screen. A scene is a script on the hub; the app only starts it.

import { useEffect, useRef, useState } from "preact/hooks";
import { call, entities, status } from "../hass";
import { AWAY, GUEST_MODE, type Scene, scenes } from "../home";
import { canControl } from "../model";

function SceneButton({ scene, large }: { scene: Scene; large: boolean }) {
  const states = entities.value;
  const entity = states[scene.id];
  const guest = states[GUEST_MODE]?.state === "on";
  // Guest mode makes Away do nothing (plan.md), so do not offer it.
  const paused = scene.id === AWAY && guest;
  const disabled = status.value !== "online" || !canControl(entity) || paused;

  // A script is only "on" while it runs, often for a blink. Keep the button
  // lit a moment so a tap is always acknowledged.
  const [tapped, setTapped] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const on = entity?.state === "on";
  const active = scene.toggle ? on : on || tapped;
  const does = paused ? "Paused while Guest mode is on" : scene.does;

  const press = () => {
    if (scene.toggle) {
      void call(on ? "input_boolean.turn_off" : "input_boolean.turn_on", scene.id);
      return;
    }
    setTapped(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTapped(false), 1400);
    void call("script.turn_on", scene.id);
  };

  return (
    <button
      class="scene"
      type="button"
      role={scene.toggle ? "switch" : undefined}
      aria-checked={scene.toggle ? on : undefined}
      aria-label={scene.name}
      title={large ? undefined : does}
      data-scene={scene.id}
      data-active={active}
      data-toggle={scene.toggle === true}
      disabled={disabled}
      onClick={press}
    >
      <span class="scene-name">{scene.name}</span>
      {large && <span class="scene-does">{does}</span>}
      {scene.toggle && <span class="scene-state">{on ? "On" : "Off"}</span>}
    </button>
  );
}

/** The row on top of the Home screen. */
export function SceneRow() {
  return (
    <div class="scene-row" role="group" aria-label="Scenes">
      {scenes.map((scene) => (
        <SceneButton key={scene.id} scene={scene} large={false} />
      ))}
    </div>
  );
}

/** The Scenes screen: the same nine, large, each with what it does. */
export function SceneGrid() {
  return (
    <div class="scene-grid" role="group" aria-label="Scenes">
      {scenes.map((scene) => (
        <SceneButton key={scene.id} scene={scene} large={true} />
      ))}
    </div>
  );
}
