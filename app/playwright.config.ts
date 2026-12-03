import { defineConfig, devices } from "@playwright/test";

// Browser tests run against the test bench (`make bench`), which serves the
// built app the same way the hub will: /local/home/index.html.
export default defineConfig({
  testDir: "e2e",
  // One bench, shared state: run tests one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  // A test may take this long in all; one check, click or page load only part
  // of it, so that the step that is stuck is the one that fails and is named.
  timeout: 45_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:8123/local/home/",
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    // A trace (DOM, network, console at every step) of a failure in CI, where
    // nobody can watch the browser. Locally: `npm run e2e -- --trace on`.
    trace: process.env.CI ? "retain-on-failure" : "off",
  },
  projects: [
    { name: "sign-in", testMatch: "sign-in.setup.ts" },
    {
      name: "dashboard",
      testMatch: "*.spec.ts",
      dependencies: ["sign-in"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1340, height: 800 },
        storageState: "e2e/.auth/state.json",
      },
    },
  ],
});
