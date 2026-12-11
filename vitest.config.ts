import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.ts"],
    // Three.js / FontLoader pull vendor assets; keep isolation light.
    pool: "forks",
  },
});
