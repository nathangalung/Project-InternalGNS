import path from "node:path"
import { defineConfig } from "vitest/config"

// Playwright covers .tsx, no line gate.
const logicFiles = [
  "src/lib/!(useListScreen).ts",
  "src/components/shared/*.ts",
  "src/features/**/!(hooks|types|wizard-styles).ts",
]
const hookFiles = ["src/lib/useListScreen.ts", "src/hooks/*.ts", "src/features/**/hooks.ts"]

const hookTests = "src/**/*.hook.test.{ts,tsx}"

// No app plugins keeps tests fast.
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "logic",
          environment: "node",
          // The style test reads it.
          css: { include: /tailwind\.css/ },
          include: ["src/**/*.test.ts"],
          exclude: [hookTests],
        },
      },
      {
        extends: true,
        test: {
          name: "hooks",
          environment: "happy-dom",
          // Test iframes load mocked URLs.
          environmentOptions: { happyDOM: { settings: { enableIframePageLoading: true } } },
          include: [hookTests],
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: [...logicFiles, ...hookFiles],
      // v8 reports components logic tests import.
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.tsx", "src/test/**"],
      reporter: ["text", "html", "json-summary"],
      // Global thresholds would count glob matches.
      thresholds: Object.fromEntries([
        ...logicFiles.map((glob) => [glob, { statements: 98, branches: 95 }]),
        ...hookFiles.map((glob) => [glob, { statements: 90 }]),
      ]),
    },
  },
})
