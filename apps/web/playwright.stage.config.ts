import { defineConfig } from "@playwright/test";
import { E2E_DB } from "./playwright.config";

// D-820: the stage tour runs where Nova lives — the local (desktop) mode, no login, the seed's owner as the local person
// (DEMO_OWNER_ID of apps/worker/src/online/seed.ts) — on the same disposable database as the other e2e specs.
// `npx playwright test -c playwright.stage.config.ts` (MANDAT_E2E_DB_URL, MANDAT_CHROMIUM as for playwright.config.ts).
const PORT = 3102;
const CONTROL = 3199;

export default defineConfig({
  testDir: "e2e",
  testMatch: "stage-tour.spec.ts",
  timeout: 360_000,
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.MANDAT_CHROMIUM ?? "/opt/pw-browsers/chromium" },
  },
  webServer: [
    // a stand-in for `mandat local`'s control endpoint: an agent to send with, a voice key "there" (e2e/fake-control.mjs)
    { command: `node e2e/fake-control.mjs ${CONTROL}`, port: CONTROL, reuseExistingServer: false, timeout: 10_000 },
    {
      command: `node node_modules/next/dist/bin/next start -p ${PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${PORT}/home`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        MANDAT_DB_URL: E2E_DB, MANDAT_LOCAL_OWNER: "d0000000-0000-4000-8000-0000000000a1", MANDAT_DEMO_AGENTS: "1", NEXT_TELEMETRY_DISABLED: "1",
        MANDAT_LOCAL_CONTROL_URL: `http://127.0.0.1:${CONTROL}`, MANDAT_LOCAL_CONTROL_TOKEN: "e2e-control-token-not-secret",
      },
    },
  ],
});
