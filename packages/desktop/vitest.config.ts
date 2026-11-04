import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      // Electron entry points and DOM glue are covered by the E2E test (added next),
      // so the unit-coverage gate measures the logic modules only.
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts', 'src/appIpc.ts', 'src/approvalMain.ts', 'src/awarenessMain.ts', 'src/notchMain.ts', 'src/preloadNotch.ts', 'src/capture/screen.ts', 'src/fileIo.ts', 'src/preload.ts', 'src/preloadMain.ts', 'src/security.ts', 'src/renderer/**', 'src/ipc.ts'],
    },
  },
})
