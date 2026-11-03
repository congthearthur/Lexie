import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  reporter: 'list',
  use: { viewport: { width: 720, height: 800 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
