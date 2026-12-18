import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";

const braveCandidates = [
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
  process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/brave-browser",
  "/usr/bin/brave",
  "/snap/bin/brave",
].filter((path): path is string => Boolean(path));

const braveExecutablePath = process.env.BRAVE_EXECUTABLE_PATH ?? braveCandidates.find(existsSync);
const projects = [
  { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ...(braveExecutablePath
    ? [{
        name: "brave",
        use: {
          ...devices["Desktop Chrome"],
          launchOptions: { executablePath: braveExecutablePath },
        },
      }]
    : []),
];

if (!braveExecutablePath) {
  console.warn("Brave E2E project not available. Install Brave or set BRAVE_EXECUTABLE_PATH.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  projects,
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4173",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
  },
});