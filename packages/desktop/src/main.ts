import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { createClaudeProvider, fromSdkClient } from '@ultron/core'
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, safeStorage, screen, Tray } from 'electron'
import { registerAppIpc } from './appIpc'
import { registerAwareness, type AwarenessMain } from './awarenessMain'
import { createApprovalSignals, withApprovals } from './notch/approvalSource'
import { registerNotch, type NotchMain } from './notchMain'
import { createDisplayReader } from './screen/displays'
import { registerApproval, type ApprovalMain } from './approvalMain'
import { createSampleProposal } from './approval/sample'
import type { AskMessage } from './ask/controller'
import { parseAskInput } from './ask/input'
import { createAskService } from './ask/service'
import { createSuggestionChat } from './chat/suggestions'
import { createApprovalThread } from './chat/approvalThread'
import { summariseDay } from './chat/daySummary'
import { createThreadStore } from './chat/thread'
import { captureDisplay } from './capture/screen'
import { runHelperBinary } from './screen/helperBinary'
import { createScreenReader } from './screen/readerProcess'
import { appendLineTo, fsFileIo, readTailLines } from './fileIo'
import { CHANNELS } from './ipc'
import { clampOverlayHeight, computeOverlayBounds, OVERLAY_MIN_HEIGHT } from './overlay/bounds'
import { initialOverlayState, reduceOverlay, type OverlayEvent, type OverlayState } from './overlay/state'
import { getPlatform } from './platform'
import { hardenWindow } from './security'
import { createServices, type Services } from './services'
import { encodePng, renderRingIcon } from './tray/icon'
import { buildMenuEntries, type MenuActions } from './tray/menu'

const APP_NAME = 'Ultron'
const AUDIT_FILE = 'audit.jsonl'
/** Home reads only the end of the audit file: a day's lines fit well inside this. */
const AUDIT_TAIL_BYTES = 512 * 1024
const TRAY_ICON_SIZE = 22
const OVERLAY_WIDTH = 672

app.setName(APP_NAME)

const platform = getPlatform(process.platform)
const rendererFile = (name: string) => path.join(__dirname, 'renderer', name)
// Only macOS has a reader. If its binary is missing the run fails and ask refuses (fail closed).
const screenReader = createScreenReader(
  platform.id === 'macos' ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader')) : undefined,
)

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let overlayState: OverlayState = initialOverlayState
let overlayHeight = OVERLAY_MIN_HEIGHT
let services: Services | null = null
let activeHotkey = platform.quickAskHotkey
let approvalMain: ApprovalMain | null = null
let awareness: AwarenessMain | null = null
let notch: NotchMain | null = null

const askService = createAskService({
  services: requireServices,
  reader: screenReader,
  captureImage: () => captureDisplay(screen.getDisplayNearestPoint(screen.getCursorScreenPoint())),
  ignorePid: process.pid,
  makeProvider: (apiKey) => createClaudeProvider(fromSdkClient(new Anthropic({ apiKey }))),
})

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'Ultron',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preloadMain.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  hardenWindow(window)
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    mainWindow = null
  })
  void window.loadFile(rendererFile('index.html'))
  return window
}

function createOverlayWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: OVERLAY_MIN_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  hardenWindow(window)
  window.setContentProtection(true) // keeps the overlay out of screenshots and recordings
  window.setAlwaysOnTop(true, 'floating')
  window.on('blur', () => dispatchOverlay({ type: 'blur' }))
  void window.loadFile(rendererFile('overlay.html'))
  return window
}

function placeOverlay(display: Electron.Display): void {
  overlayWindow?.setBounds(
    computeOverlayBounds(
      display.workArea,
      { width: OVERLAY_WIDTH, height: overlayHeight },
      platform.overlayTopMargin,
    ),
  )
}

function applyOverlayState(): void {
  if (!overlayWindow) return
  if (!overlayState.visible) {
    overlayWindow.hide()
    return
  }
  placeOverlay(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()))
  overlayWindow.show()
  overlayWindow.focus()
}

function dispatchOverlay(event: OverlayEvent): void {
  overlayState = reduceOverlay(overlayState, event)
  applyOverlayState()
}

/** With the notch home the hotkey opens the notch panel; the old bar is only used where there is no notch yet. */
function quickAsk(): void {
  if (notch) return notch.onHotkey()
  dispatchOverlay({ type: 'toggle' })
}

function bindHotkey(hotkey: string): boolean {
  return globalShortcut.register(hotkey, quickAsk)
}

/** Switches the quick-ask shortcut; keeps the old one if the OS refuses the new one. */
function rebindHotkey(hotkey: string): boolean {
  const previous = activeHotkey
  globalShortcut.unregister(previous)
  if (bindHotkey(hotkey)) {
    activeHotkey = hotkey
    return true
  }
  bindHotkey(previous)
  return false
}

function openMainWindow(): void {
  if (mainWindow) mainWindow.show()
  else mainWindow = createMainWindow()
}

const menuActions = (): MenuActions => ({
  quickAsk,
  openUltron: openMainWindow,
  previewApproval: () => previewApproval(),
  previewSuggestion: () => awareness?.addSample(),
})

/** Right-clicking the Dock icon shows the same actions; unlike the menu bar, the notch cannot hide it. */
function createDockMenu(): void {
  if (platform.id !== 'macos') return
  app.dock?.setMenu(Menu.buildFromTemplate([...buildMenuEntries(menuActions(), { isDev: !app.isPackaged, includeQuit: false })]))
}

function createTray(): Tray {
  const icon = nativeImage.createFromBuffer(
    encodePng(renderRingIcon(TRAY_ICON_SIZE), TRAY_ICON_SIZE),
  )
  icon.setTemplateImage(true)
  const trayIcon = new Tray(icon)
  trayIcon.setToolTip(APP_NAME)
  trayIcon.setContextMenu(Menu.buildFromTemplate([...buildMenuEntries(menuActions(), { isDev: !app.isPackaged, includeQuit: true })]))
  return trayIcon
}

const PREVIEW_ACTION_MS = 1500
const PREVIEW_HOTKEY = 'CommandOrControl+Alt+Shift+A'
const PREVIEW_SUGGESTION_HOTKEY = 'CommandOrControl+Alt+Shift+S'

function previewApproval(): void {
  const sample = createSampleProposal(crypto.randomUUID())
  void approvalMain
    ?.requestApproval(sample, () => new Promise((resolve) => setTimeout(resolve, PREVIEW_ACTION_MS)))
    .catch((error: unknown) => console.error('[ultron] Approval preview failed', error))
}

function isFromOverlay(senderId: number): boolean {
  return overlayWindow !== null && overlayWindow.webContents.id === senderId
}

function sendToOverlay(message: AskMessage): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send(CHANNELS.askEvent, message)
  }
}

function requireServices(): Services {
  if (!services) throw new Error('Services are not ready')
  return services
}

function buildServices(secureStorageAvailable: boolean): Services {
  const dir = app.getPath('userData')
  return createServices({
    encryptor: {
      isAvailable: () => secureStorageAvailable,
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (data) => safeStorage.decryptString(Buffer.from(data)),
    },
    secretsIo: fsFileIo(path.join(dir, 'secrets.json')),
    settingsIo: fsFileIo(path.join(dir, 'settings.json')),
    spendIo: fsFileIo(path.join(dir, 'spend.json')),
    appendAudit: appendLineTo(path.join(dir, AUDIT_FILE)),
    defaults: { hotkey: platform.quickAskHotkey, monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset' },
    env: process.env,
    now: () => new Date(),
  })
}

app.whenReady().then(async () => {
  services = buildServices(await safeStorage.isAsyncEncryptionAvailable())
  activeHotkey = services.getSettings().hotkey
  mainWindow = createMainWindow()
  overlayWindow = createOverlayWindow()
  tray = createTray()
  createDockMenu()
  if (!app.isPackaged && !globalShortcut.register(PREVIEW_HOTKEY, previewApproval)) {
    console.error(`[ultron] Could not register preview hotkey ${PREVIEW_HOTKEY}`)
  }
  if (!app.isPackaged && !globalShortcut.register(PREVIEW_SUGGESTION_HOTKEY, () => awareness?.addSample())) {
    console.error(`[ultron] Could not register preview hotkey ${PREVIEW_SUGGESTION_HOTKEY}`)
  }
  if (!bindHotkey(activeHotkey)) {
    console.error(`[ultron] Could not register hotkey ${activeHotkey}`)
  }
  const awarenessMain = registerAwareness({
    services: requireServices,
    reader: screenReader,
    isBusy: () => askService.isBusy(),
    debug: !app.isPackaged,
  })
  awareness = awarenessMain
  const thread = createThreadStore({ now: () => Date.now() })
  const approvalThread = createApprovalThread({ thread, newId: () => crypto.randomUUID(), now: () => Date.now() })
  const approvalSignals = createApprovalSignals({ current: () => approvalMain?.state(), now: () => Date.now() })
  const approvals = registerApproval({
    publish: (state) => {
      approvalThread.publish(state)
      approvalSignals.onPublish(state)
    },
    services: requireServices,
    getProvider: askService.provider,
  })
  approvalMain = approvals
  if (platform.id === 'macos') {
    const chat = createSuggestionChat({
      thread,
      store: awarenessMain.suggestionStore,
      limiter: awarenessMain.limiter,
      reader: screenReader,
      ignorePid: process.pid,
      ask: (prompt, emit) =>
        void askService
          .start({ id: crypto.randomUUID(), text: prompt, includeScreen: true, forcePicture: false }, emit)
          .catch((error: unknown) => console.error('[ultron] Ask failed', error instanceof Error ? error.name : 'unknown')),
      copy: (text) => clipboard.writeText(text),
      now: () => Date.now(),
      newId: () => crypto.randomUUID(),
    })
    notch = registerNotch({
      source: withApprovals(awarenessMain.notchSource, approvalSignals),
      displays: createDisplayReader(runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader'))),
      rendererFile,
      thread,
      chat,
      approvals,
      home: {
        day: () => ({
          ...summariseDay(readTailLines(path.join(app.getPath('userData'), AUDIT_FILE), AUDIT_TAIL_BYTES), Date.now()),
          pausedUntil: awarenessMain.userPausedUntil() ?? null,
        }),
        pause: awarenessMain.pause,
        resume: awarenessMain.resume,
        openSettings: openMainWindow,
      },
      ask: askService,
      newId: () => crypto.randomUUID(),
    })
  }
  registerAppIpc({
    services,
    platformId: platform.id,
    isFromMainWindow: (senderId) => mainWindow !== null && mainWindow.webContents.id === senderId,
    rebindHotkey,
    onKeyChanged: () => {
      askService.resetProvider()
    },
    onSettingsChanged: awarenessMain.onSettingsChanged,
    getAwareness: awarenessMain.view,
  })

  ipcMain.on(CHANNELS.overlayEscape, (event) => {
    if (!isFromOverlay(event.sender.id)) return
    askService.cancel()
    dispatchOverlay({ type: 'escape' })
  })
  ipcMain.on(CHANNELS.askStart, (event, payload) => {
    if (!isFromOverlay(event.sender.id)) return
    const parsed = parseAskInput(payload)
    if (!parsed.ok) {
      console.error(`[ultron] Rejected ask payload: ${parsed.reason}`)
      return
    }
    askService.start(parsed.value, sendToOverlay).catch((error: unknown) => console.error('[ultron] Ask failed', error))
  })
  ipcMain.on(CHANNELS.askCancel, (event) => {
    if (isFromOverlay(event.sender.id)) askService.cancel()
  })
  ipcMain.on(CHANNELS.overlayResize, (event, height: unknown) => {
    if (!isFromOverlay(event.sender.id) || typeof height !== 'number') return
    overlayHeight = clampOverlayHeight(height)
    if (overlayState.visible && overlayWindow) {
      placeOverlay(screen.getDisplayMatching(overlayWindow.getBounds()))
    }
  })

  app.on('activate', () => {
    if (!mainWindow) mainWindow = createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (platform.quitWhenAllWindowsClosed) app.quit()
})

app.on('will-quit', () => {
  notch?.dispose()
  awareness?.dispose()
  askService.cancel()
  globalShortcut.unregisterAll()
  tray?.destroy()
})
