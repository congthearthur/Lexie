import path from 'node:path'
import { BrowserWindow, ipcMain, screen, systemPreferences } from 'electron'
import { CHANNELS } from './ipc'
import { createNotchController, type NotchSource } from './notch/controller'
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

export function registerNotch(deps: NotchMainDeps): NotchMain {
  const window = createNotchWindow()
  let notches = new Map<number, Notch | undefined>()

  const refreshNotches = async (): Promise<void> => {
    const result = await deps.displays.displays()
    if (result.ok) notches = new Map(result.displays.map((d) => [d.id, d.notch]))
  }

  const displayAtPointer = (): DisplayGeometry => {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    return { bounds: display.bounds, workArea: display.workArea, notch: notches.get(display.id) ?? null }
  }

  const controller = createNotchController({
    source: deps.source,
    window: {
      setBounds: (rect) => window.setBounds(rect),
      showInactive: () => window.showInactive(),
      hide: () => window.hide(),
      send: (view) => window.webContents.send(CHANNELS.notchView, view),
      sendPointer: (offset) => window.webContents.send(CHANNELS.notchPointer, offset),
      reload: () => window.webContents.reload(),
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
    void refreshNotches().then(() => controller.displaysChanged())
  }
  ipcMain.on(CHANNELS.notchReady, onReady)
  ipcMain.on(CHANNELS.notchClick, onClick)
  window.webContents.on('render-process-gone', () => controller.pageGone())
  screen.on('display-added', onDisplays)
  screen.on('display-removed', onDisplays)
  screen.on('display-metrics-changed', onDisplays)
  const unsubscribe = deps.source.subscribe(() => controller.update())

  void window.loadFile(deps.rendererFile('notch.html'))
  void refreshNotches().then(() => controller.update())

  return {
    dispose() {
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
