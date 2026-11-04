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
import { registerAwareness, type AwarenessMain } from './awarenessMain'
import { registerNotch, type NotchMain } from './notchMain'
import { createDisplayReader } from './screen/displays'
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
import { runHelperBinary } from './screen/helperBinary'
import { createScreenReader } from './screen/readerProcess'
import { resolveScreenInput, type ScreenInput } from './screen/resolve'
import { SCREEN_TEXT_PROMPT_ADDENDUM } from './screen/choose'
import { appendLineTo, fsFileIo } from './fileIo'
import { CHANNELS } from './ipc'
import { clampOverlayHeight, computeOverlayBounds, OVERLAY_MIN_HEIGHT } from './overlay/bounds'
import { initialOverlayState, quickAskHotkeyEvent, reduceOverlay, type OverlayEvent, type OverlayState } from './overlay/state'
import { getPlatform } from './platform'
import { hardenWindow } from './security'
import { createServices, type Services } from './services'
import type { AuditEntry } from './store/audit'
import { encodePng, renderRingIcon } from './tray/icon'
import { buildMenuEntries, type MenuActions } from './tray/menu'

const APP_NAME = 'Ultron'
const TRAY_ICON_SIZE = 22
const OVERLAY_WIDTH = 672
const NO_KEY_MESSAGE = 'No API key yet. Open Ultron and add your Anthropic key in Settings.'
const OVER_CAP_MESSAGE = 'Monthly spending cap reached. Raise it in Ultron Settings to continue.'
const KEY_ERROR_MESSAGE = 'Could not read the stored API key. Re-enter it in Ultron Settings.'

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
let provider: ModelProvider | null = null
let services: Services | null = null
let activeHotkey = platform.quickAskHotkey
let approvalMain: ApprovalMain | null = null
let awareness: AwarenessMain | null = null
let notch: NotchMain | null = null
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

function openMainWindow(): void {
  if (mainWindow) mainWindow.show()
  else mainWindow = createMainWindow()
}

const menuActions = (): MenuActions => ({
  quickAsk: () => dispatchOverlay(quickAskEvent()),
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
    defaults: { hotkey: platform.quickAskHotkey, monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset' },
    env: process.env,
    now: () => new Date(),
  })
}

function auditOutcome(
  modelId: string,
  usedScreen: boolean,
  screenSource: 'text' | 'image' | undefined,
  message: AskMessage,
): AuditEntry | null {
  const base = {
    type: 'ask',
    id: message.id,
    modelId,
    usedScreen,
    ...(screenSource === undefined ? {} : { screenSource }),
  } as const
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

function systemPromptFor(source: 'text' | 'image' | undefined): string {
  if (source === 'text') return `${QUICK_ASK_SYSTEM_PROMPT} ${SCREEN_TEXT_PROMPT_ADDENDUM}`
  if (source === 'image') return `${QUICK_ASK_SYSTEM_PROMPT} ${SCREEN_PROMPT_ADDENDUM}`
  return QUICK_ASK_SYSTEM_PROMPT
}

function userContentFor(text: string, input: ScreenInput | undefined) {
  if (input?.kind === 'text') return input.content
  return buildUserContent(text, input?.kind === 'image' ? input.image : undefined)
}

async function startAsk(rawPayload: unknown): Promise<void> {
  const parsed = parseAskInput(rawPayload)
  if (!parsed.ok) {
    console.error(`[ultron] Rejected ask payload: ${parsed.reason}`)
    return
  }
  const { id, text, includeScreen, forcePicture } = parsed.value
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

  let screenInput: ScreenInput | undefined
  if (includeScreen) {
    screenInput = await resolveScreenInput(
      {
        reader: screenReader,
        captureImage: () => captureDisplay(screen.getDisplayNearestPoint(screen.getCursorScreenPoint())),
        ignorePid: process.pid,
        userRules: svc.getSettings().screenExclusions,
      },
      text,
      forcePicture,
    )
    if (controller.signal.aborted) return
    if (screenInput.kind === 'failed') {
      currentAsk = null
      svc.recordAudit({ type: 'ask', id, modelId, outcome: 'blocked', usedScreen: true })
      fail(screenInput.message)
      return
    }
  }
  const screenSource = screenInput?.kind === 'failed' ? undefined : screenInput?.kind

  provider ??= createClaudeProvider(fromSdkClient(new Anthropic({ apiKey: credentials.key })))
  void runAsk({
    id,
    provider,
    request: {
      modelId,
      system: systemPromptFor(screenSource),
      messages: [{ role: 'user', content: userContentFor(text, screenInput) }],
      maxTokens: QUICK_ASK_MAX_TOKENS,
      effort: QUICK_ASK_EFFORT,
    },
    pricing: getPricing(modelId),
    signal: controller.signal,
    emit: (message) => {
      sendToOverlay(message)
      const entry = auditOutcome(modelId, includeScreen, screenSource, message)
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
    isBusy: () => currentAsk !== null,
    debug: !app.isPackaged,
  })
  awareness = awarenessMain
  if (platform.id === 'macos') {
    notch = registerNotch({
      source: awarenessMain.notchSource,
      displays: createDisplayReader(runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader'))),
      openUltron: openMainWindow,
      rendererFile,
    })
  }
  registerAppIpc({
    services,
    platformId: platform.id,
    isFromMainWindow: (senderId) => mainWindow !== null && mainWindow.webContents.id === senderId,
    rebindHotkey,
    onKeyChanged: () => {
      provider = null
    },
    onSettingsChanged: awarenessMain.onSettingsChanged,
    getAwareness: awarenessMain.view,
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
  notch?.dispose()
  awareness?.dispose()
  cancelCurrentAsk()
  globalShortcut.unregisterAll()
  tray?.destroy()
})
