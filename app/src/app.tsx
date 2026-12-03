// The frame around every screen: title, tabs, connection state, banners and
// the one-line notice. Which screen shows is part of the address.

import { signal } from "@preact/signals";
import type { FunctionComponent } from "preact";
import { useCallback, useState } from "preact/hooks";
import { FloorPlan } from "./components/FloorPlan";
import { RoomSheet } from "./components/RoomSheet";
import { Routines } from "./components/Routines";
import { SceneRow, ScenesScreen } from "./components/Scenes";
import { StatusList } from "./components/StatusList";
import { entities, loaded, notice, signIn, signOut, status } from "./hass";
import { ALERT_SENSOR, HOME_TEMPERATURE, type Room, rooms } from "./home";
import { connectionLabel, homeSummary, lightsOn } from "./model";

function Home() {
  const [selected, setSelected] = useState<Room | null>(null);
  const close = useCallback(() => setSelected(null), []);
  return (
    <>
      <main class="home-screen">
        <SceneRow />
        <div class="layout">
          <FloorPlan onSelect={setSelected} />
          <aside class="side">
            <StatusList />
            <button class="quiet-button" type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </aside>
        </div>
      </main>
      {selected && <RoomSheet room={selected} onClose={close} />}
    </>
  );
}

// A screen is one entry here: a tab in the header and a component that owns
// its <main>. The current one lives in the address (#scenes), so the browser's
// back button and a reload both do what you expect.
interface ScreenEntry {
  id: string;
  name: string;
  Screen: FunctionComponent;
}
const HOME: ScreenEntry = { id: "home", name: "Home", Screen: Home };
const SCREENS: readonly ScreenEntry[] = [
  HOME,
  { id: "scenes", name: "Scenes", Screen: ScenesScreen },
  { id: "routines", name: "Routines", Screen: Routines },
];

const readScreen = () => SCREENS.find((candidate) => `#${candidate.id}` === location.hash) ?? HOME;
const screen = signal(readScreen());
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
  return <p class="summary">{homeSummary(lightsOn(rooms, states), states[HOME_TEMPERATURE])}</p>;
}

function Banners() {
  const alert = entities.value[ALERT_SENSOR]?.state;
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
  const { Screen } = screen.value;
  return (
    <div class="app" data-status={status.value} data-loaded={loaded.value}>
      <header class="top">
        <div>
          <h1>Home</h1>
          <Summary />
        </div>
        <nav class="tabs" aria-label="Screens">
          {SCREENS.map((item) => (
            <a key={item.id} href={`#${item.id}`} aria-current={screen.value === item ? "page" : undefined}>
              {item.name}
            </a>
          ))}
        </nav>
        <span class="link" data-status={status.value}>
          {connectionLabel(status.value)}
        </span>
      </header>
      <Banners />
      <Screen />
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
