import { defineConfig } from 'playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  // Every test opens its own page and mocks its own API, so they can overlap.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:4173/prism/',
    headless: true,
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
  },
  webServer: { command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173/prism/', reuseExistingServer: !process.env.CI },
})
