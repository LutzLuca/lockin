import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "apps/*/bench/**/*.test.ts",
      "oxlint-plugin-lockin/**/*.test.ts",
    ],
  },
});
