import { defineConfig } from "@playwright/test";

// Browser checks of the built app. They expect the API to be serving the generated
// test data (python tests/contract_server.py), which also serves frontend/dist.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts",
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:8765/",
    launchOptions: {
      // Software WebGL, so the 3D views can be drawn on machines without a graphics card.
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    },
  },
});
