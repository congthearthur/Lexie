import path from 'node:path'
import { BrowserWindow, ipcMain, screen, systemPreferences } from 'electron'
import { parseAskInput, type AskInput } from './ask/input'
import { routeAsk } from './agent/route'
import type { AgentService } from './agent/service'
import type { AskService } from './ask/service'
import { createThreadExposure } from './chat/exposure'
import { streamIntoMessage } from './chat/streaming'
import type { SuggestionChat } from './chat/suggestions'
import { addMessage, type ThreadStore } from './chat/thread'
import type { ApprovalMain } from './approvalMain'
import type { PauseOption } from './awareness/pause'
import { CHANNELS, type DayReply, type ReviseReply } from './ipc'
import { createNotchController, type NotchSource } from './notch/controller'
import { createBoundsAnimator } from './notch/boundsAnimator'
import { geometryFor } from './notch/geometry'
import type { DisplayGeometry, Notch } from './notch/layout'
import type { DisplayReader } from './screen/displays'
import { parseChipPayload, parsePausePayload } from './notchIpc'
import { hardenWindow } from './security'

export interface NotchMainDeps {
  readonly source: NotchSource
  readonly displays: DisplayReader
  readonly rendererFile: (name: string) => string
  /** Today's chat, the suggestion chips, and asking. */
  readonly thread: ThreadStore
  readonly chat: SuggestionChat
  /** The panel has just opened: the first hello is put in the chat if it is due. */
  readonly onPanelOpened: () => void
  /** The page confirms the first hello has been on screen long enough to read. */
  readonly onNoticeShown: () => void
  /** Three quick clicks on the sleeping bar: wake him for good (awareness on). */
  readonly onWake: () => void
  readonly approvals: Pick<ApprovalMain, 'handleEvent' | 'revise'>
  /** Home: today's activity and the user's pause. */
  readonly home: {
    readonly day: () => DayReply
    readonly pause: (option: PauseOption) => void
    readonly resume: () => void
    readonly openSettings: () => void
  }
  readonly ask: AskService
  /** Typed requests without screen context go here when it exists (it has tools). */
  readonly agent?: AgentService
  readonly newId: () => string
}

export interface NotchMain {
  /** The quick-ask hotkey: opens the panel with the cursor in the Message box, or closes it. */
  readonly onHotkey: () => void
  /** Sends a message as if it was typed in the panel (same path), and opens the panel so the answer can be seen. */
  readonly say: (text: string) => void
  /** Brings the panel up (it never closes it). */
  readonly open: () => void
  readonly dispose: () => void
}

const IS_MAC = process.platform === 'darwin'

/** A non-activating panel at the top of the screen: it never takes focus or activates Lexie. */
function createNotchWindow(): BrowserWindow {
  const window = new BrowserWindow({
    // a non-activating panel is a macOS thing; elsewhere it is a plain frameless, non-focusable window
    ...(IS_MAC ? { type: 'panel' as const } : {}),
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
  window.setAlwaysOnTop(true, IS_MAC ? 'pop-up-menu' : 'screen-saver') // above the menu bar
  if (IS_MAC) window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  else window.setVisibleOnAllWorkspaces(true)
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

  // the page only holds the chat while the panel is open
  const exposure = createThreadExposure({
    messages: () => deps.thread.get().messages,
    roll: () => deps.thread.roll(),
    opened: deps.onPanelOpened,
    send: (messages) => alive() && window.webContents.send(CHANNELS.notchThread, { messages }),
  })

  const boundsAnimator = createBoundsAnimator({
    setBounds: (rect) => alive() && window.setBounds(rect),
    now: () => Date.now(),
    reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })

  const controller = createNotchController({
    source: deps.source,
    // every call checks the window still exists: a late update while quitting must not throw
    window: {
      setBounds: (rect) => alive() && boundsAnimator.moveTo(rect),
      showInactive: () => alive() && window.showInactive(),
      hide: () => alive() && window.hide(),
      send: (view) => {
        if (!alive()) return
        window.webContents.send(CHANNELS.notchView, view)
        exposure.setOpen(view.surface === 'open')
      },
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
    if (!fromNotch(event)) return
    controller.pageReady()
    exposure.pageReady()
  }
  const onClick = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) controller.surfaceEvent({ type: 'click' })
  }
  const onEscape = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) controller.surfaceEvent({ type: 'escape' })
  }
  const onPin = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) controller.surfaceEvent({ type: 'togglePin' })
  }
  const onChip = (event: Electron.IpcMainEvent, payload: unknown): void => {
    if (!fromNotch(event)) return
    const parsed = parseChipPayload(payload)
    if (!parsed.ok) return
    deps.chat.chip(parsed.messageId, parsed.chip).catch((error: unknown) => console.error('[ultron] Chip failed', error instanceof Error ? error.name : 'unknown'))
  }
  /** One typed message: the same path for the panel's Message box and for text sent from the app. */
  const send = (input: AskInput): void => {
    const { text } = input
    const answerId = deps.newId()
    const at = Date.now()
    // a question about the screen, and its answer, never go back to a turn that has tools
    const screenMark = input.includeScreen ? { fromScreen: true } : {}
    deps.thread.apply((t) => addMessage(t, { id: deps.newId(), from: 'me', text, at, chips: [], streaming: false, ...screenMark }, at))
    deps.thread.apply((t) => addMessage(t, { id: answerId, from: 'ultron', text: '', at, chips: [], streaming: true, ...screenMark }, at))
    // one request at a time: a new message ends the one before it (and "Not now"s its open card)
    deps.agent?.cancel()
    deps.ask.cancel()
    const emit = streamIntoMessage(deps.thread, answerId)
    const started =
      routeAsk(input, deps.agent !== undefined) === 'agent' && deps.agent
        ? deps.agent.start(input, emit, { answerId })
        : deps.ask.start(input, emit)
    started
      .catch((error: unknown) => console.error('[ultron] Ask failed', error instanceof Error ? error.name : 'unknown'))
  }
  const onAsk = (event: Electron.IpcMainEvent, payload: unknown): void => {
    if (!fromNotch(event)) return
    const parsed = parseAskInput(payload)
    if (parsed.ok) send(parsed.value)
  }
  const onApproval = (event: Electron.IpcMainEvent, payload: unknown): void => {
    if (fromNotch(event)) deps.approvals.handleEvent(payload)
  }
  const onRevise = (event: Electron.IpcMainInvokeEvent, payload: unknown): Promise<ReviseReply> | ReviseReply =>
    event.sender.id === window.webContents.id ? deps.approvals.revise(payload) : { ok: false, reason: 'Not allowed.' }
  const onDay = (event: Electron.IpcMainInvokeEvent): DayReply =>
    event.sender.id === window.webContents.id ? deps.home.day() : { entries: [], spentUsd: 0, pausedUntil: null }
  const onPause = (event: Electron.IpcMainEvent, payload: unknown): void => {
    const option = parsePausePayload(payload)
    if (fromNotch(event) && option !== undefined) deps.home.pause(option)
  }
  const onResume = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) deps.home.resume()
  }
  const onSettings = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) deps.home.openSettings()
  }
  const onPoke = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) controller.poke()
  }
  const onNoticeShown = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) deps.onNoticeShown()
  }
  const onWake = (event: Electron.IpcMainEvent): void => {
    if (fromNotch(event)) deps.onWake()
  }
  const onCancel = (event: Electron.IpcMainEvent): void => {
    if (!fromNotch(event)) return
    deps.agent?.cancel()
    deps.ask.cancel()
  }
  const onDisplays = (): void => {
    void refreshNotches().then((alive) => alive && controller.displaysChanged())
  }
  ipcMain.on(CHANNELS.notchReady, onReady)
  ipcMain.on(CHANNELS.notchClick, onClick)
  ipcMain.on(CHANNELS.notchEscape, onEscape)
  ipcMain.on(CHANNELS.notchPin, onPin)
  ipcMain.on(CHANNELS.notchChip, onChip)
  ipcMain.on(CHANNELS.notchAsk, onAsk)
  ipcMain.on(CHANNELS.notchCancel, onCancel)
  ipcMain.on(CHANNELS.notchApproval, onApproval)
  ipcMain.handle(CHANNELS.notchRevise, onRevise)
  ipcMain.handle(CHANNELS.notchDay, onDay)
  ipcMain.on(CHANNELS.notchPause, onPause)
  ipcMain.on(CHANNELS.notchResume, onResume)
  ipcMain.on(CHANNELS.notchSettings, onSettings)
  ipcMain.on(CHANNELS.notchPoke, onPoke)
  ipcMain.on(CHANNELS.notchNoticeShown, onNoticeShown)
  ipcMain.on(CHANNELS.notchWake, onWake)
  window.on('blur', () => controller.surfaceEvent({ type: 'blur' }))
  window.webContents.on('render-process-gone', () => controller.pageGone())
  screen.on('display-added', onDisplays)
  screen.on('display-removed', onDisplays)
  screen.on('display-metrics-changed', onDisplays)
  const unsubscribeThread = deps.thread.subscribe(exposure.changed)
  // suggestions turn into messages as the store changes; the 1 s tick also rolls the chat over at midnight
  const unsubscribe = deps.source.subscribe(() => {
    controller.update()
    deps.chat.sync()
    deps.thread.roll()
  })

  void window.loadFile(deps.rendererFile('notch.html'))
  void refreshNotches().then((alive) => alive && controller.update())

  return {
    onHotkey: () => controller.surfaceEvent({ type: 'hotkey' }),
    open: () => controller.surfaceEvent({ type: 'open' }),
    say(text) {
      controller.surfaceEvent({ type: 'open' })
      send({ id: deps.newId(), text, includeScreen: false, forcePicture: false })
    },
    dispose() {
      disposed = true
      clearTimeout(retry)
      unsubscribe()
      unsubscribeThread()
      boundsAnimator.stop()
      controller.dispose()
      ipcMain.off(CHANNELS.notchReady, onReady)
      ipcMain.off(CHANNELS.notchClick, onClick)
      ipcMain.off(CHANNELS.notchEscape, onEscape)
      ipcMain.off(CHANNELS.notchPin, onPin)
      ipcMain.off(CHANNELS.notchChip, onChip)
      ipcMain.off(CHANNELS.notchAsk, onAsk)
      ipcMain.off(CHANNELS.notchCancel, onCancel)
      ipcMain.off(CHANNELS.notchApproval, onApproval)
      ipcMain.removeHandler(CHANNELS.notchRevise)
      ipcMain.removeHandler(CHANNELS.notchDay)
      ipcMain.off(CHANNELS.notchPause, onPause)
      ipcMain.off(CHANNELS.notchResume, onResume)
      ipcMain.off(CHANNELS.notchSettings, onSettings)
      ipcMain.off(CHANNELS.notchPoke, onPoke)
      ipcMain.off(CHANNELS.notchNoticeShown, onNoticeShown)
      ipcMain.off(CHANNELS.notchWake, onWake)
      screen.off('display-added', onDisplays)
      screen.off('display-removed', onDisplays)
      screen.off('display-metrics-changed', onDisplays)
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
