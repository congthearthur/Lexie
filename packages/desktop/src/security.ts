import type { BrowserWindow } from 'electron'

/**
 * Locks a window down: no popups, no navigation away from the bundled UI,
 * and every permission request (camera, mic, notifications...) is denied
 * until a feature explicitly asks for it through the permissions manager.
 */
export function hardenWindow(window: BrowserWindow): void {
  const { webContents } = window
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  webContents.session.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  )
}
