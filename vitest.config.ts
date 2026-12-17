import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    // C-1214: `npm run coverage` is the ≥90% lib/ gate made durable — these
    // numbers ride the ledger, so any future run re-measures the same way.
    coverage: {
      provider: "v8",
      include: ["lib/**"],
      exclude: ["lib/__tests__/**"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage-tmp",
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
