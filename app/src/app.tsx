import { signal } from "@preact/signals";
import { useCallback, useState } from "preact/hooks";
import { FloorPlan } from "./components/FloorPlan";
import { RoomSheet } from "./components/RoomSheet";
import { Routines } from "./components/Routines";
import { SceneGrid, SceneRow } from "./components/Scenes";
import { StatusList } from "./components/StatusList";
import { entities, loaded, notice, signIn, signOut, status } from "./hass";
import { type Room, rooms } from "./home";
import { degrees, lightsOn } from "./model";

// Which screen is showing lives in the address (#scenes), so the browser's
// back button and a reload both do what you expect.
const SCREENS = [
  { id: "home", name: "Home" },
  { id: "scenes", name: "Scenes" },
  { id: "routines", name: "Routines" },
] as const;
type ScreenId = (typeof SCREENS)[number]["id"];

const readScreen = (): ScreenId => SCREENS.find((s) => `#${s.id}` === location.hash)?.id ?? "home";
const screen = signal<ScreenId>(readScreen());
window.addEventListener("hashchange", () => {
  screen.value = readScreen();
});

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

function Home() {
  const [selected, setSelected] = useState<Room | null>(null);
  const close = useCallback(() => setSelected(null), []);
  return (
    <>
      <SceneRow />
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
    </>
  );
}

function Dashboard() {
  return (
    <div class="app" data-status={status.value} data-loaded={loaded.value}>
      <header class="top">
        <div>
          <h1>Home</h1>
          <Summary />
        </div>
        <nav class="tabs" aria-label="Screens">
          {SCREENS.map((item) => (
            <a key={item.id} href={`#${item.id}`} aria-current={screen.value === item.id ? "page" : undefined}>
              {item.name}
            </a>
          ))}
        </nav>
        <span class="link" data-status={status.value}>
          {status.value === "online" ? "Live" : status.value === "offline" ? "Offline" : "Connecting"}
        </span>
      </header>
      <Banners />
      {screen.value === "home" && <Home />}
      {screen.value === "scenes" && (
        <main class="scenes-screen">
          <SceneGrid />
        </main>
      )}
      {screen.value === "routines" && <Routines />}
      {notice.value && (
        <p class="notice" role="status">
          {notice.value}
        </p>
      )}
    </div>
  );
}

export function App() {
  if (status.value === "starting") return null;
  if (status.value === "signed-out") return <SignIn />;
  return <Dashboard />;
}
