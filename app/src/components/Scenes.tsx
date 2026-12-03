// Scene buttons: a compact row on the Home screen and large ones on the
// Scenes screen. A scene is a script on the hub; the app only starts it.

import { useEffect, useRef, useState } from "preact/hooks";
import { call, entities, setOn, usable } from "../hass";
import { type Scene, scenes } from "../home";

/** Milliseconds a tapped scene stays lit: long enough to see, short enough not to look like a mode. */
const TAPPED_MS = 1400;

function SceneButton({ scene, large }: { scene: Scene; large: boolean }) {
  const states = entities.value;
  const entity = states[scene.id];
  // The hub ignores a paused scene (Away in Guest mode), so do not offer it.
  const pausedBy = scene.pausedBy && states[scene.pausedBy.id]?.state === "on" ? scene.pausedBy : null;
  const disabled = !usable(entity) || pausedBy !== null;

  // A script is only "on" while it runs, often for a blink. Keep the button
  // lit a moment so a tap is always acknowledged.
  const [tapped, setTapped] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const on = entity?.state === "on";
  const active = scene.toggle ? on : on || tapped;
  const does = pausedBy ? `Paused while ${pausedBy.name} is on` : scene.does;
  const doesId = `${large ? "grid" : "row"}-does-${scene.id}`;

  const press = () => {
    if (scene.toggle) {
      void setOn(scene.id, !on);
      return;
    }
    setTapped(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTapped(false), TAPPED_MS);
    void call("script.turn_on", scene.id).then((started) => {
      // Not started: the notice says why, and the button must not look as if it was.
      if (!started) setTapped(false);
    });
  };

  return (
    <button
      class="scene"
      type="button"
      {...(scene.toggle ? { role: "switch", "aria-checked": on } : {})}
      aria-label={scene.name}
      aria-describedby={doesId}
      data-active={active}
      disabled={disabled}
      onClick={press}
    >
      <span class="scene-name">{scene.name}</span>
      {/* The row has no room for it, but a screen reader still gets what the scene does. */}
      <span class={large ? "scene-does" : "visually-hidden"} id={doesId}>
        {does}
      </span>
      {scene.toggle && <span class="scene-state">{on ? "On" : "Off"}</span>}
    </button>
  );
}

/** The row on top of the Home screen. */
export function SceneRow() {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own box and legend; this is a plain labelled row
    <div class="scene-row" role="group" aria-label="Scenes">
      {scenes.map((scene) => (
        <SceneButton key={scene.id} scene={scene} large={false} />
      ))}
    </div>
  );
}

/** The Scenes screen: the same scenes, large, each with what it does. */
export function ScenesScreen() {
  return (
    <main class="scenes-screen">
      {/* biome-ignore lint/a11y/useSemanticElements: as in SceneRow */}
      <div class="scene-grid" role="group" aria-label="Scenes">
        {scenes.map((scene) => (
          <SceneButton key={scene.id} scene={scene} large={true} />
        ))}
      </div>
    </main>
  );
}
