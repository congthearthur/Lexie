import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import {
  createClaudeProvider,
  fromSdkClient,
  getPricing,
  selectModel,
  type ModelProvider,
} from '@ultron/core'
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, safeStorage, screen, Tray } from 'electron'
import { registerAppIpc } from './appIpc'
import { registerApproval, type ApprovalMain } from './approvalMain'
import { createSampleProposal } from './approval/sample'
import { runAsk, type AskMessage } from './ask/controller'
import {
  MODEL_ROUTES,
  QUICK_ASK_EFFORT,
  QUICK_ASK_MAX_TOKENS,
  QUICK_ASK_SYSTEM_PROMPT,
  SCREEN_PROMPT_ADDENDUM,
  QUICK_ASK_TIER,
} from './ask/config'
import { parseAskInput } from './ask/input'
import { buildUserContent } from './capture/image'
import { captureDisplay } from './capture/screen'
import { appendLineTo, fsFileIo } from './fileIo'
import { CHANNELS } from './ipc'
import { clampOverlayHeight, computeOverlayBounds, OVERLAY_MIN_HEIGHT } from './overlay/bounds'
import { initialOverlayState, quickAskHotkeyEvent, reduceOverlay, type OverlayEvent, type OverlayState } from './overlay/state'
import { getPlatform } from './platform'
import { hardenWindow } from './security'
import { createServices, type Services } from './services'
import type { AuditEntry } from './store/audit'
import { encodePng, renderRingIcon } from './tray/icon'

const APP_NAME = 'Ultron'
const TRAY_ICON_SIZE = 22
const OVERLAY_WIDTH = 672
const NO_KEY_MESSAGE = 'No API key yet. Open Ultron and add your Anthropic key in Settings.'
const OVER_CAP_MESSAGE = 'Monthly spending cap reached. Raise it in Ultron Settings to continue.'
const SCREEN_PERMISSION_MESSAGE =
  'Screen Recording permission is needed. Open Ultron Settings > Permissions to grant it.'
const SCREEN_UNAVAILABLE_MESSAGE = 'Could not capture the screen. Try again without it.'
const KEY_ERROR_MESSAGE = 'Could not read the stored API key. Re-enter it in Ultron Settings.'

app.setName(APP_NAME)

const platform = getPlatform(process.platform)
const rendererFile = (name: string) => path.join(__dirname, 'renderer', name)

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let overlayState: OverlayState = initialOverlayState
let overlayHeight = OVERLAY_MIN_HEIGHT
let provider: ModelProvider | null = null
let services: Services | null = null
let activeHotkey = platform.quickAskHotkey
let approvalMain: ApprovalMain | null = null
let currentAsk: { readonly id: string; readonly controller: AbortController } | null = null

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

const quickAskEvent = (): OverlayEvent => quickAskHotkeyEvent(approvalMain?.hasPending() ?? false)

function bindHotkey(hotkey: string): boolean {
  return globalShortcut.register(hotkey, () => dispatchOverlay(quickAskEvent()))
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

function createTray(): Tray {
  const icon = nativeImage.createFromBuffer(
    encodePng(renderRingIcon(TRAY_ICON_SIZE), TRAY_ICON_SIZE),
  )
  icon.setTemplateImage(true)
  const trayIcon = new Tray(icon)
  trayIcon.setToolTip(APP_NAME)
  trayIcon.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Quick ask', click: () => dispatchOverlay(quickAskEvent()) },
      {
        label: 'Open Ultron',
        click: () => {
          if (mainWindow) mainWindow.show()
          else mainWindow = createMainWindow()
        },
      },
      ...(app.isPackaged
        ? []
        : [
            {
              label: 'Preview approval (dev)  ⌘⌥⇧A',
              click: () => previewApproval(),
            },
          ]),
      { type: 'separator' },
      { label: 'Quit', role: 'quit' },
    ]),
  )
  return trayIcon
}

const PREVIEW_ACTION_MS = 1500
const PREVIEW_HOTKEY = 'CommandOrControl+Alt+Shift+A'

function previewApproval(): void {
  const sample = createSampleProposal(crypto.randomUUID())
  void approvalMain
    ?.requestApproval(sample, () => new Promise((resolve) => setTimeout(resolve, PREVIEW_ACTION_MS)))
    .catch((error: unknown) => console.error('[ultron] Approval preview failed', error))
}

function getRevisionProvider():
  | { readonly ok: true; readonly provider: ModelProvider }
  | { readonly ok: false; readonly reason: string } {
  const svc = requireServices()
  let credentials: ReturnType<Services['apiKey']>
  try {
    credentials = svc.apiKey()
  } catch (error) {
    console.error('[ultron] Could not read the API key', error)
    return { ok: false, reason: KEY_ERROR_MESSAGE }
  }
  if (!credentials) return { ok: false, reason: NO_KEY_MESSAGE }
  if (svc.isOverCap()) return { ok: false, reason: OVER_CAP_MESSAGE }
  provider ??= createClaudeProvider(fromSdkClient(new Anthropic({ apiKey: credentials.key })))
  return { ok: true, provider }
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
    appendAudit: appendLineTo(path.join(dir, 'audit.jsonl')),
    defaults: { hotkey: platform.quickAskHotkey, monthlyCapUsd: 10, screenExclusions: [] },
    env: process.env,
    now: () => new Date(),
  })
}

function auditOutcome(
  modelId: string,
  usedScreen: boolean,
  message: AskMessage,
): AuditEntry | null {
  const base = { type: 'ask', id: message.id, modelId, usedScreen } as const
  switch (message.type) {
    case 'done':
      return {
        ...base,
        outcome: message.stopReason === 'refusal' ? 'refused' : 'done',
        ...(message.costUsd === undefined ? {} : { costUsd: message.costUsd }),
      }
    case 'error':
      return { ...base, outcome: 'error' }
    case 'cancelled':
      return { ...base, outcome: 'cancelled' }
    case 'delta':
      return null
  }
}

async function startAsk(rawPayload: unknown): Promise<void> {
  const parsed = parseAskInput(rawPayload)
  if (!parsed.ok) {
    console.error(`[ultron] Rejected ask payload: ${parsed.reason}`)
    return
  }
  const { id, text, includeScreen } = parsed.value
  cancelCurrentAsk()
  const svc = requireServices()
  const fail = (message: string): void =>
    sendToOverlay({ id, type: 'error', message, retryable: false })

  const selection = selectModel(MODEL_ROUTES, QUICK_ASK_TIER, 'personal')
  if (!selection.ok) {
    console.error(`[ultron] No allowed model: ${selection.reasons.join('; ')}`)
    fail('No model is allowed for this request.')
    return
  }
  const { modelId } = selection.route

  let credentials: ReturnType<Services['apiKey']>
  try {
    credentials = svc.apiKey()
  } catch (error) {
    console.error('[ultron] Could not read the API key', error)
    fail(KEY_ERROR_MESSAGE)
    return
  }
  if (!credentials) {
    fail(NO_KEY_MESSAGE)
    return
  }
  if (svc.isOverCap()) {
    svc.recordAudit({ type: 'ask', id, modelId, outcome: 'blocked', usedScreen: includeScreen })
    fail(OVER_CAP_MESSAGE)
    return
  }

  const controller = new AbortController()
  currentAsk = { id, controller }

  let screenshot: Awaited<ReturnType<typeof captureDisplay>> | undefined
  if (includeScreen) {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    screenshot = await captureDisplay(display)
    if (controller.signal.aborted) return
    if (!screenshot.ok) {
      currentAsk = null
      fail(screenshot.reason === 'permission' ? SCREEN_PERMISSION_MESSAGE : SCREEN_UNAVAILABLE_MESSAGE)
      return
    }
  }

  provider ??= createClaudeProvider(fromSdkClient(new Anthropic({ apiKey: credentials.key })))
  void runAsk({
    id,
    provider,
    request: {
      modelId,
      system: includeScreen ? `${QUICK_ASK_SYSTEM_PROMPT} ${SCREEN_PROMPT_ADDENDUM}` : QUICK_ASK_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: buildUserContent(text, screenshot?.ok ? screenshot.image : undefined),
        },
      ],
      maxTokens: QUICK_ASK_MAX_TOKENS,
      effort: QUICK_ASK_EFFORT,
    },
    pricing: getPricing(modelId),
    signal: controller.signal,
    emit: (message) => {
      sendToOverlay(message)
      const entry = auditOutcome(modelId, includeScreen, message)
      if (entry) svc.recordAudit(entry)
    },
  }).finally(() => {
    if (currentAsk?.id === id) currentAsk = null
  })
}

app.whenReady().then(async () => {
  services = buildServices(await safeStorage.isAsyncEncryptionAvailable())
  activeHotkey = services.getSettings().hotkey
  mainWindow = createMainWindow()
  overlayWindow = createOverlayWindow()
  overlayWindow.webContents.on('did-finish-load', () => approvalMain?.resend())
  tray = createTray()
  if (!app.isPackaged && !globalShortcut.register(PREVIEW_HOTKEY, previewApproval)) {
    console.error(`[ultron] Could not register preview hotkey ${PREVIEW_HOTKEY}`)
  }
  if (!bindHotkey(activeHotkey)) {
    console.error(`[ultron] Could not register hotkey ${activeHotkey}`)
  }
  registerAppIpc({
    services,
    platformId: platform.id,
    isFromMainWindow: (senderId) => mainWindow !== null && mainWindow.webContents.id === senderId,
    rebindHotkey,
    onKeyChanged: () => {
      provider = null
    },
  })

  approvalMain = registerApproval({
    isFromOverlay,
    sendToOverlay: (channel, payload) => {
      if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send(channel, payload)
    },
    dispatchOverlay,
    getOverlayState: () => overlayState,
    services: requireServices,
    getProvider: getRevisionProvider,
  })

  ipcMain.on(CHANNELS.overlayEscape, (event) => {
    if (!isFromOverlay(event.sender.id)) return
    if (approvalMain?.handleEscape()) return
    cancelCurrentAsk()
    dispatchOverlay({ type: 'escape' })
  })
  ipcMain.on(CHANNELS.askStart, (event, payload) => {
    if (isFromOverlay(event.sender.id)) {
      startAsk(payload).catch((error: unknown) => console.error('[ultron] Ask failed', error))
    }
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
