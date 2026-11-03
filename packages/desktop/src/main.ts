import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import {
  createClaudeProvider,
  fromSdkClient,
  getPricing,
  selectModel,
  type ModelProvider,
} from '@ultron/core'
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, screen, Tray, nativeImage } from 'electron'
import { runAsk, type AskMessage } from './ask/controller'
import {
  MODEL_ROUTES,
  QUICK_ASK_EFFORT,
  QUICK_ASK_MAX_TOKENS,
  QUICK_ASK_SYSTEM_PROMPT,
  QUICK_ASK_TIER,
} from './ask/config'
import { parseAskInput } from './ask/input'
import { CHANNELS } from './ipc'
import { clampOverlayHeight, computeOverlayBounds, OVERLAY_MIN_HEIGHT } from './overlay/bounds'
import { initialOverlayState, reduceOverlay, type OverlayEvent, type OverlayState } from './overlay/state'
import { getPlatform } from './platform'
import { hardenWindow } from './security'
import { encodePng, renderRingIcon } from './tray/icon'

const APP_NAME = 'Ultron'
const TRAY_ICON_SIZE = 22
const OVERLAY_WIDTH = 672
const NO_KEY_MESSAGE =
  'No Anthropic API key found. Set ANTHROPIC_API_KEY in the shell that starts Ultron, then restart it.'

app.setName(APP_NAME)

const platform = getPlatform(process.platform)
const rendererFile = (name: string) => path.join(__dirname, 'renderer', name)

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let overlayState: OverlayState = initialOverlayState
let overlayHeight = OVERLAY_MIN_HEIGHT
let provider: ModelProvider | null = null
let currentAsk: { readonly id: string; readonly controller: AbortController } | null = null

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'Ultron',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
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

function registerQuickAsk(): void {
  const registered = globalShortcut.register(platform.quickAskHotkey, () =>
    dispatchOverlay({ type: 'toggle' }),
  )
  if (!registered) {
    console.error(`[ultron] Could not register hotkey ${platform.quickAskHotkey}`)
  }
}

function createTray(): Tray {
  const icon = nativeImage.createFromBuffer(
    encodePng(renderRingIcon(TRAY_ICON_SIZE), TRAY_ICON_SIZE),
  )
  icon.setTemplateImage(true)
  const trayIcon = new Tray(icon)
  trayIcon.setToolTip(APP_NAME)
  trayIcon.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Quick ask', click: () => dispatchOverlay({ type: 'toggle' }) },
      {
        label: 'Open Ultron',
        click: () => {
          if (mainWindow) mainWindow.show()
          else mainWindow = createMainWindow()
        },
      },
      { type: 'separator' },
      { label: 'Quit', role: 'quit' },
    ]),
  )
  return trayIcon
}

function isFromOverlay(senderId: number): boolean {
  return overlayWindow !== null && overlayWindow.webContents.id === senderId
}

function sendToOverlay(message: AskMessage): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send(CHANNELS.askEvent, message)
  }
}

function cancelCurrentAsk(): void {
  currentAsk?.controller.abort()
  currentAsk = null
}

function hasCredentials(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_AUTH_TOKEN)
}

function getProvider(): ModelProvider {
  provider ??= createClaudeProvider(fromSdkClient(new Anthropic()))
  return provider
}

function startAsk(rawPayload: unknown): void {
  const parsed = parseAskInput(rawPayload)
  if (!parsed.ok) {
    console.error(`[ultron] Rejected ask payload: ${parsed.reason}`)
    return
  }
  const { id, text } = parsed.value
  cancelCurrentAsk()

  if (!hasCredentials()) {
    sendToOverlay({ id, type: 'error', message: NO_KEY_MESSAGE, retryable: false })
    return
  }
  const selection = selectModel(MODEL_ROUTES, QUICK_ASK_TIER, 'personal')
  if (!selection.ok) {
    console.error(`[ultron] No allowed model: ${selection.reasons.join('; ')}`)
    sendToOverlay({ id, type: 'error', message: 'No model is allowed for this request.', retryable: false })
    return
  }

  const controller = new AbortController()
  currentAsk = { id, controller }
  void runAsk({
    id,
    provider: getProvider(),
    request: {
      modelId: selection.route.modelId,
      system: QUICK_ASK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
      maxTokens: QUICK_ASK_MAX_TOKENS,
      effort: QUICK_ASK_EFFORT,
    },
    pricing: getPricing(selection.route.modelId),
    signal: controller.signal,
    emit: sendToOverlay,
  }).finally(() => {
    if (currentAsk?.id === id) currentAsk = null
  })
}

app.whenReady().then(() => {
  mainWindow = createMainWindow()
  overlayWindow = createOverlayWindow()
  tray = createTray()
  registerQuickAsk()

  ipcMain.on(CHANNELS.overlayEscape, (event) => {
    if (!isFromOverlay(event.sender.id)) return
    cancelCurrentAsk()
    dispatchOverlay({ type: 'escape' })
  })
  ipcMain.on(CHANNELS.askStart, (event, payload) => {
    if (isFromOverlay(event.sender.id)) startAsk(payload)
  })
  ipcMain.on(CHANNELS.askCancel, (event) => {
    if (isFromOverlay(event.sender.id)) cancelCurrentAsk()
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
  cancelCurrentAsk()
  globalShortcut.unregisterAll()
  tray?.destroy()
})
