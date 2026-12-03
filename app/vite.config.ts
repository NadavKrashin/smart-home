import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative asset paths: Home Assistant serves the build from /local/home/.
  base: "./",
  plugins: [preact()],
  build: {
    target: "es2022",
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
