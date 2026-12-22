import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Ensure local preview server checks bypass any sandbox HTTP proxy
delete process.env.http_proxy;
delete process.env.https_proxy;
delete process.env.HTTP_PROXY;
delete process.env.HTTPS_PROXY;

function findCachedChromiumExecutable(): string | undefined {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    return undefined;
  }

  const cacheDir = path.join(localAppData, 'ms-playwright');
  if (!fs.existsSync(cacheDir)) {
    return undefined;
  }

  const entries = fs
    .readdirSync(cacheDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('chromium-'))
    .map((entry) => entry.name)
    .sort()
    .reverse();

  for (const dirName of entries) {
    for (const sub of ['chrome-win64', 'chrome-win']) {
      const candidate = path.join(cacheDir, dirName, sub, 'chrome.exe');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

const cachedChromiumPath = findCachedChromiumExecutable();

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    ...(cachedChromiumPath
      ? { launchOptions: { executablePath: cachedChromiumPath } }
      : { channel: 'msedge' }),
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 30000,
  },
});
