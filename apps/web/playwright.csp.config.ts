import { defineConfig } from "@playwright/test"
import { apiURL, baseURL } from "./e2e/support/env"
import base from "./playwright.config"

// Fixtures fail any CSP violation.
export default defineConfig({
  ...base,
  webServer: {
    command: "bun run build && bun e2e/support/csp-serve.ts",
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: "pipe",
    env: { VITE_API_URL: apiURL },
  },
})
