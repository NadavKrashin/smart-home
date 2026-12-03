import { useCallback, useState } from "preact/hooks";
import { FloorPlan } from "./components/FloorPlan";
import { RoomSheet } from "./components/RoomSheet";
import { StatusList } from "./components/StatusList";
import { entities, loaded, signIn, signOut, status } from "./hass";
import { type Room, rooms } from "./home";
import { degrees, lightsOn } from "./model";

function SignIn() {
  return (
    <main class="sign-in">
      <h1>Home</h1>
      <p>Sign in with your Home Assistant account to see the apartment.</p>
      <button class="primary-button" type="button" onClick={() => void signIn()}>
        Sign in
      </button>
    </main>
  );
}

/** One quiet line under the title: how many lights are on and how warm it is. */
function Summary() {
  if (!loaded.value) return <p class="summary">{status.value === "offline" ? "No data yet" : "Connecting…"}</p>;
  const states = entities.value;
  const count = lightsOn(rooms, states);
  const lights = count === 0 ? "All lights off" : count === 1 ? "1 light on" : `${count} lights on`;
  const temperature = degrees(states["sensor.living_temperature"]?.state);
  return <p class="summary">{temperature ? `${lights} · ${temperature} inside` : lights}</p>;
}

function Banners() {
  const alert = entities.value["sensor.oref_alert"]?.state;
  return (
    <>
      {status.value === "offline" && (
        <p class="banner" data-kind="offline" role="status">
          <strong>Hub offline.</strong>{" "}
          {loaded.value ? "Showing the last known state. Reconnecting…" : "Trying to reach it…"}
        </p>
      )}
      {alert === "alert" && (
        <p class="banner" data-kind="alert" role="alert">
          <strong>Home Front Command alert.</strong> Go to the shelter.
        </p>
      )}
      {alert === "pre_alert" && (
        <p class="banner" data-kind="pre-alert" role="alert">
          <strong>Early warning.</strong> An alert may follow soon.
        </p>
      )}
    </>
  );
}

function Dashboard() {
  const [selected, setSelected] = useState<Room | null>(null);
  const close = useCallback(() => setSelected(null), []);
  return (
    <div class="app" data-status={status.value} data-loaded={loaded.value}>
      <header class="top">
        <div>
          <h1>Home</h1>
          <Summary />
        </div>
        <span class="link" data-status={status.value}>
          {status.value === "online" ? "Live" : status.value === "offline" ? "Offline" : "Connecting"}
        </span>
      </header>
      <Banners />
      <main class="layout">
        <FloorPlan onSelect={setSelected} />
        <aside class="side">
          <StatusList />
          <button class="quiet-button" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </aside>
      </main>
      {selected && <RoomSheet room={selected} onClose={close} />}
    </div>
  );
}

export function App() {
  if (status.value === "starting") return null;
  if (status.value === "signed-out") return <SignIn />;
  return <Dashboard />;
}
