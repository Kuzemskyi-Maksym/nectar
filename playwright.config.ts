import { defineConfig } from "@playwright/test";

/** Set BASE_URL to test a deployed playground instead of the local build. */
const deployed = process.env["BASE_URL"];

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 3,
  reporter: "list",
  use: { baseURL: deployed ?? "http://localhost:4173", viewport: { width: 1440, height: 900 } },
  ...(deployed ? {} : { webServer: { command: "npx vite preview playground --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: false } }),
});
