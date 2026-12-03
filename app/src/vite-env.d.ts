/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * The Home Assistant to talk to, e.g. `VITE_HASS_URL=http://localhost:8123 npm run dev`.
   * Unset, the dev server uses the test bench and a build uses the origin that serves it.
   */
  readonly VITE_HASS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
