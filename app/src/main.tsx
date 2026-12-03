import { render } from "preact";
import { App } from "./app";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { start } from "./hass";
import "./styles.css";

const root = document.getElementById("app");
if (!root) throw new Error('index.html has no element with id "app"');

render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
  root,
);
void start();
