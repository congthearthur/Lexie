import path from 'node:path'
import { BrowserWindow, ipcMain, screen, systemPreferences } from 'electron'
import { CHANNELS } from './ipc'
import { createNotchController, type NotchSource } from './notch/controller'
import { geometryFor } from './notch/geometry'
import type { DisplayGeometry, Notch } from './notch/layout'
import type { DisplayReader } from './screen/displays'
import { hardenWindow } from './security'

export interface NotchMainDeps {
  readonly source: NotchSource
  readonly displays: DisplayReader
  readonly openUltron: () => void
  readonly rendererFile: (name: string) => string
}

export interface NotchMain {
  readonly dispose: () => void
}

/** A non-activating panel at the top of the screen: it never takes focus or activates Ultron. */
function createNotchWindow(): BrowserWindow {
  const window = new BrowserWindow({
    type: 'panel',
    width: 38,
    height: 32,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    acceptFirstMouse: true,
    enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(__dirname, 'preloadNotch.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  hardenWindow(window)
  window.setContentProtection(true) // stays out of screenshots and recordings
  window.setAlwaysOnTop(true, 'pop-up-menu') // above the menu bar
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  return window
}

/** After a failed notch read, try again this long later (until one succeeds). */
const NOTCH_RETRY_MS = 30_000

export function registerNotch(deps: NotchMainDeps): NotchMain {
  const window = createNotchWindow()
  let disposed = false
  let retry: ReturnType<typeof setTimeout> | undefined
  // undefined until macOS has answered: "unknown" gets a safe fallback, never "no notch"
  let notches: ReadonlyMap<number, Notch | undefined> | undefined

  const refreshNotches = async (): Promise<boolean> => {
    const result = await deps.displays.displays()
    if (disposed) return false
    if (result.ok) {
      notches = new Map(result.displays.map((d) => [d.id, d.notch]))
      return true
    }
    clearTimeout(retry)
    retry = setTimeout(() => void refreshNotches().then((ok) => ok && controller.displaysChanged()), NOTCH_RETRY_MS)
    return true
  }

  const alive = (): boolean => !disposed && !window.isDestroyed()

  const displayAtPointer = (): DisplayGeometry =>
    geometryFor(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), notches)

  const controller = createNotchController({
    source: deps.source,
    // every call checks the window still exists: a late update while quitting must not throw
    window: {
      setBounds: (rect) => alive() && window.setBounds(rect),
      showInactive: () => alive() && window.showInactive(),
      hide: () => alive() && window.hide(),
      send: (view) => alive() && window.webContents.send(CHANNELS.notchView, view),
      sendPointer: (offset) => alive() && window.webContents.send(CHANNELS.notchPointer, offset),
      reload: () => alive() && window.webContents.reload(),
      setFocusable: (on) => {
        if (!alive()) return
        if (!on) window.blur() // a window that stays key after setFocusable(false) would keep the keyboard
        window.setFocusable(on)
      },
      focus: () => alive() && window.focus(),
    },
    displayAtPointer,
    cursor: () => screen.getCursorScreenPoint(),
    reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })

  const fromNotch = (event: Electron.IpcMainEvent): boolean => event.sender.id === window.webContents.id
  const onReady = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) controller.pageReady()
  }
  const onClick = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) deps.openUltron()
  }
  const onDisplays = (): void => {
    void refreshNotches().then((alive) => alive && controller.displaysChanged())
  }
  ipcMain.on(CHANNELS.notchReady, onReady)
  ipcMain.on(CHANNELS.notchClick, onClick)
  window.webContents.on('render-process-gone', () => controller.pageGone())
  screen.on('display-added', onDisplays)
  screen.on('display-removed', onDisplays)
  screen.on('display-metrics-changed', onDisplays)
  const unsubscribe = deps.source.subscribe(() => controller.update())

  void window.loadFile(deps.rendererFile('notch.html'))
  void refreshNotches().then((alive) => alive && controller.update())

  return {
    dispose() {
      disposed = true
      clearTimeout(retry)
      unsubscribe()
      controller.dispose()
      ipcMain.off(CHANNELS.notchReady, onReady)
      ipcMain.off(CHANNELS.notchClick, onClick)
      screen.off('display-added', onDisplays)
      screen.off('display-removed', onDisplays)
      screen.off('display-metrics-changed', onDisplays)
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
