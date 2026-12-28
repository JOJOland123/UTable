/// <reference types="@vitest/browser/providers/playwright" />
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { defineConfig } from "vitest/config";

function resolveChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROME_PATH) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return undefined;
    }
  } catch {
    // ignore and fall back to system browser
  }
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((p) => existsSync(p));
}

const executablePath = resolveChromiumExecutable();

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  test: {
    include: ["tests/browser/**/*.browser.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: "playwright",
      instances: [
        {
          browser: "chromium",
          viewport: { width: 1280, height: 800 },
          launch: {
            ...(executablePath ? { executablePath } : {}),
            args: ["--no-sandbox"],
          },
        },
      ],
    },
  },
});
