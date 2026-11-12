import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { createClaudeProvider, createRegistry, fromSdkClient, type ConnectorRegistry } from '@ultron/core'
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, safeStorage, screen, shell, Tray } from 'electron'
import { registerAppIpc } from './appIpc'
import { createAutomations, type Automations } from './automations/wiring'
import { registerWatchersIpc } from './watchersIpc'
import { registerAwareness, type AwarenessMain } from './awarenessMain'
import { createApprovalSignals, withApprovals } from './notch/approvalSource'
import { withNotice } from './notch/noticeSource'
import { registerNotch, type NotchMain } from './notchMain'
import { createDisplayReader } from './screen/displays'
import { registerApproval, type ApprovalMain } from './approvalMain'
import { createSampleProposal } from './approval/sample'
import { createAskService } from './ask/service'
import { createNotice } from './chat/notice'
import { saveAndApply } from './store/safeSave'
import { wakePatch } from './store/wake'
import { createSuggestionChat, type SuggestionChat } from './chat/suggestions'
import { createApprovalThread } from './chat/approvalThread'
import { buildDayReply } from './chat/daySummary'
import { createThreadStore } from './chat/thread'
import { captureDisplay } from './capture/screen'
import { runHelperBinary } from './screen/helperBinary'
import { createRemindersClient } from './connectors/reminders/client'
import { createRemindersConnector } from './connectors/reminders/connector'
import { createCalendarClient } from './connectors/calendar/client'
import { createMailClient } from './connectors/mail/client'
import { createMailConnector } from './connectors/mail/connector'
import { createReplyDrafter } from './connectors/mail/draft'
import { createMailChat } from './mailSort/chat'
import { createMailLedger } from './mailSort/ledger'
import { createMailModelSetup } from './mailSort/model'
import { createReadToMe } from './mailSort/readToMe'
import { createSorter } from './mailSort/sorter'
import { withMailSuggestions } from './mailSort/source'
import { createMailSuggestionStore } from './mailSort/store'
import { createSummaryDelivery } from './mailSort/summary'
import { createSummaryClock } from './mailSort/summaryClock'
import { createSummaryTap } from './mailSort/summaryTap'
import { createMailWatcher, type MailWatcher } from './mailSort/watcher'
import { AWARENESS_TIER, QUICK_ASK_TIER } from './ask/config'
import { createCalendarConnector } from './connectors/calendar/connector'
import { createAgentService, type AgentService } from './agent/service'
import { createCalendarChat } from './calendarWatch/chat'
import { createLedger } from './calendarWatch/ledger'
import { withCalendarSuggestions } from './calendarWatch/source'
import { createCalendarSuggestionStore } from './calendarWatch/store'
import { createWatcher, type Watcher } from './calendarWatch/watcher'
import { createScreenReader } from './screen/readerProcess'
import { appendLineTo, fsFileIo, readTailLines } from './fileIo'
import { CHANNELS } from './ipc'
import { getPlatform } from './platform'
import { hardenWindow } from './security'
import { createServices, type Services } from './services'
import { encodePng, renderRingIcon } from './tray/icon'
import { buildMenuEntries, type MenuActions } from './tray/menu'

/** The name the product shows people. */
const APP_NAME = 'Lexie'
/** The name the app was first stored under. Electron ties the data folder and the keychain item that guards the API key to it, so it stays. */
const STORAGE_NAME = 'Ultron'
const AUDIT_FILE = 'audit.jsonl'
/** Home reads only the end of the audit file: a day's lines fit well inside this. */
const AUDIT_TAIL_BYTES = 512 * 1024
const TRAY_ICON_SIZE = 22

app.setName(STORAGE_NAME)

const platform = getPlatform(process.platform)
const rendererFile = (name: string) => path.join(__dirname, 'renderer', name)
// Only macOS has a reader. If its binary is missing the run fails and ask refuses (fail closed).
const screenReader = createScreenReader(
  platform.id === 'macos' ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader')) : undefined,
)

// The first Reminders call can wait on the macOS permission prompt, so it gets a longer limit than screen reads.
const REMINDERS_TIMEOUT_MS = 60_000
const remindersClient = createRemindersClient(
  platform.id === 'macos'
    ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader'), { timeoutMs: REMINDERS_TIMEOUT_MS })
    : undefined,
)

const calendarClient = createCalendarClient(
  platform.id === 'macos'
    ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader'), { timeoutMs: REMINDERS_TIMEOUT_MS })
    : undefined,
)

// Reading a busy inbox through Mail's scripting interface can take a while, and the first call waits on the macOS prompt.
const MAIL_TIMEOUT_MS = 90_000
/** How often the mail summary clock looks at the time (a summary is due once a slot has passed). */
const MAIL_SUMMARY_TICK_MS = 60_000
const mailClient = createMailClient(
  platform.id === 'macos'
    ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader'), { timeoutMs: MAIL_TIMEOUT_MS })
    : undefined,
)

let agent: AgentService | undefined
let calendarWatcher: Watcher | undefined
let mailWatcher: MailWatcher | undefined
let mailSummaryTimer: ReturnType<typeof setInterval> | undefined
let automations: Automations | undefined
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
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
    title: 'Lexie',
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

/** The quick-ask hotkey and the tray item open (or close) the notch panel, on every platform. */
function quickAsk(): void {
  notch?.onHotkey()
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
    defaults: { hotkey: platform.quickAskHotkey, monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [] },
    env: process.env,
    now: () => new Date(),
  })
}

app.whenReady().then(async () => {
  services = buildServices(await safeStorage.isAsyncEncryptionAvailable())
  activeHotkey = services.getSettings().hotkey
  mainWindow = createMainWindow()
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
    isBusy: () => askService.isBusy() || (agent?.isBusy() ?? false),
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
  const remindersConnector = createRemindersConnector(remindersClient)
  const mailDraftModel = createMailModelSetup({ apiKey: () => requireServices().apiKey() }, QUICK_ASK_TIER)
  const mailConnector = createMailConnector(mailClient, {
    draftReply: createReplyDrafter({
      model: mailDraftModel,
      isOverCap: () => requireServices().isOverCap(),
      audit: (entry) => requireServices().recordAudit(entry),
      newId: () => crypto.randomUUID(),
    }),
  })
  // Automations: rules that notice things (files first), the Watchers page, and the notch taps that open it.
  // The registry is read lazily because it includes the connectors this module makes.
  let agentRegistry: ConnectorRegistry | undefined
  const automationsMain = createAutomations({
    userDataDir: app.getPath('userData'),
    homeDir: app.getPath('home'),
    io: fsFileIo,
    hash: (text) => createHash('sha256').update(text).digest('hex').slice(0, 24),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    registry: () => {
      if (!agentRegistry) throw new Error('The connector registry is not ready')
      return agentRegistry
    },
    settings: { get: () => requireServices().getSettings(), update: (patch) => requireServices().updateSettings(patch) },
    isPaused: () => awarenessMain.notchSource.paused(),
    thread,
    audit: (entry) => requireServices().recordAudit(entry),
    request: (proposal, execute) => approvals.requestApproval(proposal, execute),
    openInApp: (noticedId) => {
      openMainWindow()
      const window = mainWindow
      if (!window) return
      const send = (): void => window.webContents.send(CHANNELS.watchersOpened, noticedId)
      if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
      else send()
    },
    showChat: () => notch?.open(),
    sentenceModel: createMailModelSetup({ apiKey: () => requireServices().apiKey() }, AWARENESS_TIER),
    isOverCap: () => requireServices().isOverCap(),
    trashItem: (target) => shell.trashItem(target),
    isDirectory: (folder) => {
      try {
        return statSync(folder).isDirectory()
      } catch {
        return false
      }
    },
    // one timer function serves the repeating check and the one-shot trigger budget: a budget that is not cleared in time only repeats a harmless rejection
    setTimer: (fn, ms) => setInterval(fn, ms),
    clearTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    context: () => ({ now: new Date(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    enabled: platform.id === 'macos',
  })
  automations = automationsMain
  agentRegistry = createRegistry(platform.id === 'macos' ? [remindersConnector, createCalendarConnector(calendarClient), mailConnector, ...automationsMain.connectors] : [])
  automationsMain.apply()
  if (agentRegistry.definitions().length > 0) {
    agent = createAgentService({
      services: requireServices,
      provider: askService.provider,
      registry: agentRegistry,
      approvals,
      thread,
      now: () => new Date(),
      timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      newId: () => crypto.randomUUID(),
    })
  }
  // Calendar reminder suggestions: reads the calendar on a timer (only when the switch is on), applies local
  // rules, and offers a reminder through the Reminders connector and the normal approval card. No model call.
  const calendarSuggestions = createCalendarSuggestionStore()
  const calendarLedgerIo = fsFileIo(path.join(app.getPath('userData'), 'calendar-suggestions.json'))
  const calendarLedger = createLedger({
    load: () => calendarLedgerIo.read() ?? undefined,
    save: (text) => calendarLedgerIo.write(text),
    now: () => Date.now(),
    hash: (text) => createHash('sha256').update(text).digest('hex').slice(0, 24),
  })
  const createReminder = remindersConnector.tools.find((tool) => tool.name === 'create')
  const reminderContext = () => ({ now: new Date(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const calendarChat = createCalendarChat({
    thread,
    store: calendarSuggestions,
    ledger: calendarLedger,
    audit: (entry) => requireServices().recordAudit(entry),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    reminder: {
      propose: async (candidate) => {
        if (!createReminder || !('propose' in createReminder)) throw new Error('no reminder tool')
        return createReminder.propose({ title: candidate.reminderTitle, due: candidate.dueLocal }, reminderContext())
      },
      commit: async (approved) => {
        if (!createReminder || !('commit' in createReminder)) return { ok: false, text: 'no reminder tool' }
        return createReminder.commit(approved, reminderContext(), {})
      },
    },
    request: (proposal, execute) => approvals.requestApproval(proposal, execute),
  })
  // Mail: sorts the inbox on a timer (only when the switch is on), taps for priority mail, summarises twice a day.
  const isMailOn = (): boolean => platform.id === 'macos' && requireServices().getSettings().mailSorting
  const isMailActive = (): boolean => isMailOn() && !awarenessMain.notchSource.paused()
  const mailSuggestions = createMailSuggestionStore()
  const mailLedgerIo = fsFileIo(path.join(app.getPath('userData'), 'mail-sort.json'))
  const mailLedger = createMailLedger({
    load: () => mailLedgerIo.read() ?? undefined,
    save: (text) => mailLedgerIo.write(text),
    now: () => Date.now(),
    hash: (text) => createHash('sha256').update(text).digest('hex').slice(0, 24),
  })
  const mailSortModel = createMailModelSetup({ apiKey: () => requireServices().apiKey() }, AWARENESS_TIER)
  const summaryTap = createSummaryTap()
  const junkTool = mailConnector.tools.find((tool) => tool.name === 'move_to_junk')
  const mailChat = createMailChat({
    thread,
    store: mailSuggestions,
    ledger: mailLedger,
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    readToMe: createReadToMe({
      client: mailClient,
      model: mailSortModel,
      isOverCap: () => requireServices().isOverCap(),
      isOn: isMailOn,
      audit: (entry) => requireServices().recordAudit(entry),
      newId: () => crypto.randomUUID(),
    }),
    reminder: {
      propose: async (title) => {
        if (!createReminder || !('propose' in createReminder)) throw new Error('no reminder tool')
        return createReminder.propose({ title }, reminderContext())
      },
      commit: async (approved) => {
        if (!createReminder || !('commit' in createReminder)) return { ok: false, text: 'no reminder tool' }
        return createReminder.commit(approved, reminderContext(), {})
      },
    },
    junk: {
      propose: async (ids) => {
        if (!junkTool || !('propose' in junkTool)) throw new Error('no junk tool')
        return junkTool.propose({ ids: ids.join(',') }, reminderContext())
      },
      commit: async (ids) => {
        if (!junkTool || !('commit' in junkTool)) return { ok: false, text: 'no junk tool' }
        return junkTool.commit({}, reminderContext(), { ids: ids.join(',') })
      },
    },
    note: (messageId, note) => agent?.addNote(messageId, note),
    request: (proposal, execute) => approvals.requestApproval(proposal, execute),
  })
  mailWatcher = createMailWatcher({
    client: mailClient,
    ledger: mailLedger,
    store: mailSuggestions,
    sort: createSorter(mailSortModel),
    isOverCap: () => requireServices().isOverCap(),
    onCapped: () => mailChat.postNote('I paused sorting your email: the monthly spending cap is reached. It carries on when the cap is raised or the month changes.'),
    isActive: isMailActive,
    isAccountOn: (accountId) => !requireServices().getSettings().mailAccountsOff.includes(accountId),
    audit: (entry) => requireServices().recordAudit(entry),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    setTimer: (fn, ms) => setInterval(fn, ms),
    clearTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  })
  mailSuggestions.subscribe(mailChat.sync)
  const mailSummaryIo = fsFileIo(path.join(app.getPath('userData'), 'mail-summary.json'))
  const localNow = (): string => {
    const d = new Date()
    const two = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
  }
  const summaryDelivery = createSummaryDelivery({
    // a summary only goes out once the inbox has been read since the Mac woke, so it never covers a half-read night
    isActive: () => isMailActive() && (mailWatcher?.caughtUp() ?? false),
    take: () => mailWatcher?.takeSummary() ?? [],
    chat: mailChat,
    tap: summaryTap,
    label: (key) => (Number(key.slice(-5, -3)) < 12 ? 'Morning' : 'Evening'),
  })
  const summaryClock = createSummaryClock({
    slots: () => requireServices().getSettings().summaryTimes,
    nowLocal: localNow,
    load: () => {
      const text = mailSummaryIo.read()
      return typeof text === 'string' && /^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/.test(text.trim()) ? text.trim() : undefined
    },
    save: (key) => mailSummaryIo.write(key),
    deliver: (key) => summaryDelivery.deliver(key),
  })
  const applyMailSetting = (): void => {
    if (isMailOn()) {
      mailWatcher?.start()
      mailSummaryTimer ??= setInterval(() => {
        // read first when a summary is due, so the summary covers what arrived while he was asleep
        void (summaryClock.isDue() && isMailActive() ? (mailWatcher?.readNow() ?? Promise.resolve()) : Promise.resolve()).then(() => summaryClock.tick())
      }, MAIL_SUMMARY_TICK_MS)
    } else {
      mailWatcher?.stop()
      if (mailSummaryTimer !== undefined) clearInterval(mailSummaryTimer)
      mailSummaryTimer = undefined
    }
  }
  applyMailSetting()
  const isCalendarOn = (): boolean => platform.id === 'macos' && requireServices().getSettings().calendarSuggestions
  calendarWatcher = createWatcher({
    client: calendarClient,
    ledger: calendarLedger,
    store: calendarSuggestions,
    isActive: () => isCalendarOn() && !awarenessMain.notchSource.paused(),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    setTimer: (fn, ms) => setInterval(fn, ms),
    clearTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  })
  calendarSuggestions.subscribe(calendarChat.sync)
  const applyCalendarSetting = (): void => {
    if (isCalendarOn()) calendarWatcher?.start()
    else calendarWatcher?.stop()
  }
  applyCalendarSetting()
  {
    const suggestionChat = createSuggestionChat({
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
    // Lexie's first hello: until it has been shown, nothing is read (unless the user already chose)
    const notice = createNotice({
      thread,
      now: () => Date.now(),
      settings: {
        get: () => requireServices().getSettings(),
        save: (patch) =>
          saveAndApply(
            {
              current: () => requireServices().getSettings(),
              update: (change) => requireServices().updateSettings(change),
              apply: awarenessMain.onSettingsChanged,
              logError: (message, name) => console.error(`[ultron] ${message}`, name),
            },
            patch,
          ),
      },
    })
    const chat: SuggestionChat = {
      sync() {
        suggestionChat.sync()
        notice.sync()
        calendarChat.sync()
        mailChat.sync()
        automationsMain.chat.sync()
      },
      chip: async (messageId, chip) => {
        if (notice.chip(messageId, chip)) return
        if (await calendarChat.chip(messageId, chip)) return
        if (await mailChat.chip(messageId, chip)) return
        if (await automationsMain.chat.chip(messageId, chip)) return
        await suggestionChat.chip(messageId, chip)
      },
    }
    notch = registerNotch({
      source: withApprovals(withNotice(automationsMain.source(withMailSuggestions(withCalendarSuggestions(awarenessMain.notchSource, calendarSuggestions, isCalendarOn), mailSuggestions, isMailOn, summaryTap)), notice), approvalSignals),
      onPanelOpened: () => {
        notice.sync()
        summaryTap.clear() // opening the panel is how a posted summary is read
      },
      onNoticeShown: notice.shown,
      onWake: () => {
        // only a sleeping Lexie can be woken this way; the first hello is never skipped
        const patch = wakePatch(requireServices().getSettings())
        if (!patch) return
        saveAndApply(
          {
            current: () => requireServices().getSettings(),
            update: (change) => requireServices().updateSettings(change),
            apply: awarenessMain.onSettingsChanged,
            logError: (message, name) => console.error(`[ultron] ${message}`, name),
          },
          patch,
        )
      },
      // only macOS can read the notch; elsewhere the notch window falls back to a plain shape under the menu bar
      displays: createDisplayReader(platform.id === 'macos' ? runHelperBinary(path.join(__dirname, 'helper', 'ultron-reader')) : undefined),
      rendererFile,
      thread,
      chat,
      approvals,
      home: {
        day: () =>
          buildDayReply(
            () => readTailLines(path.join(app.getPath('userData'), AUDIT_FILE), AUDIT_TAIL_BYTES),
            Date.now(),
            awarenessMain.userPausedUntil(),
          ),
        pause: awarenessMain.pause,
        resume: awarenessMain.resume,
        openSettings: openMainWindow,
      },
      ask: askService,
      ...(agent === undefined ? {} : { agent }),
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
    onSettingsChanged: (saved) => {
      awarenessMain.onSettingsChanged(saved)
      applyCalendarSetting()
      applyMailSetting()
    },
    getAwareness: awarenessMain.view,
    readRemindersStatus: async () => {
      const result = await remindersClient.status()
      return result.ok ? result.status : 'unknown'
    },
    readCalendarStatus: async () => {
      const result = await calendarClient.status()
      return result.ok ? result.status : 'unknown'
    },
    readMailAccounts: async () => {
      if (!requireServices().getSettings().mailSorting) return []
      const status = await mailClient.status()
      if (!status.ok || status.status !== 'granted' || !status.running) return []
      const accounts = await mailClient.accounts()
      return accounts.ok ? accounts.accounts : []
    },
    readMailStatus: async () => {
      const result = await mailClient.status()
      return result.ok ? result.status : 'unknown'
    },
  })

  registerWatchersIpc({
    service: automationsMain.service,
    isFromMainWindow: (senderId) => mainWindow !== null && mainWindow.webContents.id === senderId,
    getWindow: () => mainWindow ?? undefined,
    tell: (text) => notch?.say(text),
    draftFromSentence: (sentence) => automationsMain.drafter.draft(sentence),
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
  calendarWatcher?.stop()
  mailWatcher?.stop()
  automations?.dispose()
  if (mailSummaryTimer !== undefined) clearInterval(mailSummaryTimer)
  agent?.cancel()
  askService.cancel()
  globalShortcut.unregisterAll()
  tray?.destroy()
})
