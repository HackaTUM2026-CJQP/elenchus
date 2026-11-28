import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

// Unit tests for the pure modules (scheduler, playback, quiz flow). WxtVitest
// applies wxt.config.ts (the `@` alias) and provides WXT's auto-imports and a
// fake `browser`/`storage` for code that touches extension APIs.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".output/**", ".wxt/**"],
  },
});
