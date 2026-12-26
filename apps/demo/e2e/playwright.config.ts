import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "html" : "list",
  timeout: 30_000,

  use: {
    baseURL: "http://localhost:3333",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Pin the browser timezone so slot availability is deterministic regardless of
    // the host machine's local timezone. This matches the demo's availability rules
    // (America/New_York), guaranteeing every enabled weekday has bookable slots.
    timezoneId: "America/New_York",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: "npm run dev",
    port: 3333,
    cwd: path.resolve(__dirname, ".."),
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // Render the server in the same timezone the browser is pinned to (see use.timezoneId)
    // so SSR and client produce identical timezone-dependent markup — avoids hydration mismatch.
    env: {
      TZ: "America/New_York",
      ...(process.env.E2E_WITH_DB && {
        DATABASE_URL: "postgresql://thebookingkit:thebookingkit@localhost:5432/thebookingkit",
        // Throwaway data, so the admin view may be open (see src/lib/admin-access.ts)
        DEMO_PUBLIC_ADMIN: "1",
      }),
    },
  },

  globalSetup: process.env.E2E_WITH_DB ? "./global-setup.ts" : undefined,
  globalTeardown: process.env.E2E_WITH_DB ? "./global-teardown.ts" : undefined,
});
