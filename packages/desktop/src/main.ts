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
import { inQuietHours } from './automations/engine'
import { createChannelApproval, DRAFT_TTL_MS, type ChannelApproval } from './channels/approval'
import { createChannelConversation } from './channels/conversation'
import { createNotchChannel } from './channels/notchChannel'
import type { ChannelId } from './channels/types'
import { createWhatsAppChannel, type WhatsAppChannel } from './channels/whatsapp/channel'
import { createWhatsAppPairing } from './channels/whatsapp/pairing'
import { createRelayClient, type RelayCredentials } from './channels/whatsapp/relayClient'
import { createLegalMail, type LegalMail } from './legalMail/wiring'
import { createAsksCheck } from './openList/asked'
import { createOpenListStore } from './openList/store'
import { createMailConnector } from './connectors/mail/connector'
import { createReplyDrafter } from './connectors/mail/draft'
import { createMailChat } from './mailSort/chat'
import { createMailLedger } from './mailSort/ledger'
import { createMailModelSetup } from './mailSort/model'
import { createReadToMe } from './mailSort/readToMe'
import { createSorter } from './mailSort/sorter'
import { withMailSuggestions } from './mailSort/source'
import { createMailSuggestionStore } from './mailSort/store'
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
let legalMail: LegalMail | undefined
let whatsappChannel: WhatsAppChannel | undefined
let applyWhatsappSetting: () => void = () => {}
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
  const draftReply = createReplyDrafter({
    model: mailDraftModel,
    isOverCap: () => requireServices().isOverCap(),
    audit: (entry) => requireServices().recordAudit(entry),
    newId: () => crypto.randomUUID(),
  })
  // The threads that wait on the owner or on someone else (titles only, on this Mac), and the door a chat turn came through.
  const openListIo = fsFileIo(path.join(app.getPath('userData'), 'mail-open-list.json'))
  const openList = createOpenListStore({ load: () => openListIo.read() ?? undefined, save: (text) => openListIo.write(text), now: () => Date.now() })
  let channelApproval: ChannelApproval | undefined
  let turnOrigin: ChannelId | undefined
  const mailConnector = createMailConnector(mailClient, {
    draftReply,
    openList: { store: openList, now: () => Date.now() },
    offerReply: async (messageId, instruction) => {
      if (channelApproval === undefined || turnOrigin === undefined) throw new Error('not in a channel conversation')
      await channelApproval.draft(turnOrigin, messageId, instruction)
      return 'The draft was sent to the owner.'
    },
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
  const mailSummaryIo = fsFileIo(path.join(app.getPath('userData'), 'mail-summary.json'))
  const localNow = (): string => {
    const d = new Date()
    const two = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
  }
  // Channels: the notch (always) and WhatsApp (through the relay, when paired and switched on).
  const readRelayCredentials = (): RelayCredentials | undefined => {
    const raw = requireServices().readSecret('whatsapp-device')
    if (raw === undefined) return undefined
    try {
      const value = JSON.parse(raw) as Partial<RelayCredentials>
      return typeof value.deviceId === 'string' && typeof value.token === 'string' ? { deviceId: value.deviceId, token: value.token } : undefined
    } catch {
      return undefined
    }
  }
  const relay = createRelayClient({ baseUrl: () => process.env.LEXIE_RELAY_URL, credentials: readRelayCredentials, fetch })
  const whatsappPairing = createWhatsAppPairing({
    relay,
    loadCredentials: readRelayCredentials,
    saveCredentials: (credentials) => void requireServices().writeSecret('whatsapp-device', JSON.stringify(credentials)),
    clearCredentials: () => requireServices().removeSecret('whatsapp-device'),
    ensureListening: () => {
      requireServices().updateSettings({ whatsappEnabled: true })
      applyWhatsappSetting()
    },
    setOwner: (number) => {
      requireServices().updateSettings(number === undefined ? { whatsappOwner: '', whatsappEnabled: false } : { whatsappOwner: number, whatsappEnabled: true })
      applyWhatsappSetting()
    },
  })
  const channelOwner = (): string | undefined => requireServices().getSettings().whatsappOwner || undefined
  whatsappChannel = createWhatsAppChannel({
    relay,
    ownerNumber: channelOwner,
    isEnabled: () => platform.id === 'macos' && requireServices().getSettings().whatsappEnabled,
    templates: { recap: 'lexie_recap', alert: 'lexie_alert' },
    onError: (kind) => console.error('[ultron] WhatsApp', kind),
    onPaired: (number) => whatsappPairing.paired(number),
    now: () => Date.now(),
  })
  const whatsapp = whatsappChannel
  applyWhatsappSetting = () => {
    if (platform.id === 'macos' && requireServices().getSettings().whatsappEnabled && process.env.LEXIE_RELAY_URL !== undefined) whatsapp.startPolling()
    else whatsapp.stop()
  }
  legalMail = createLegalMail({
    client: mailClient,
    asks: createAsksCheck(mailSortModel),
    settings: () => requireServices().getSettings(),
    isActive: isMailActive,
    caughtUp: () => mailWatcher?.caughtUp() ?? false,
    isQuiet: () => !isMailActive() || inQuietHours(Date.now(), requireServices().getSettings().automationQuietHours),
    watcher: { peek: () => mailWatcher?.pendingSummary() ?? [], forget: (ids) => mailWatcher?.forgetSummary(ids) },
    channels: [createNotchChannel({ chat: mailChat, tap: summaryTap }), whatsapp],
    store: openList,
    recapKeyFile: mailSummaryIo,
    nowLocal: localNow,
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    audit: (entry) => requireServices().recordAudit(entry),
  })
  const legal = legalMail
  // Replying from a channel: the draft is shown there, and "send" from the paired number sends exactly that text through the mail tool.
  const sendReplyTool = mailConnector.tools.find((tool) => tool.name === 'send_reply')
  channelApproval = createChannelApproval({
    ownerNumber: channelOwner,
    propose: async (messageId, instructions) => {
      const found = await mailClient.message(messageId)
      if (!found.ok) throw new Error('mail')
      const to = found.message.replyTo.trim() === '' ? found.message.fromAddress : found.message.replyTo.trim()
      return { text: await draftReply(found.message, instructions), to }
    },
    commit: async (messageId, text) => {
      if (!sendReplyTool || !('propose' in sendReplyTool) || !('commit' in sendReplyTool)) return { ok: false, text: 'Sending is not available.' }
      const context = reminderContext()
      try {
        const card = await sendReplyTool.propose({ id: messageId, body: text }, context)
        const approved = Object.fromEntries(card.fields.map((field) => [field.key, field.value]))
        const result = await sendReplyTool.commit(approved, context, { id: messageId, body: text })
        const id = crypto.randomUUID()
        requireServices().recordAudit({ type: 'approval', id, kind: 'send', outcome: 'approved', result: result.ok ? 'done' : 'failed' })
        requireServices().recordAudit({ type: 'tool', id: crypto.randomUUID(), connector: 'mail', tool: 'send_reply', kind: 'send', outcome: result.ok ? 'approved' : 'failed', proposalId: id })
        return result
      } catch (error) {
        console.error('[ultron] A reply from a channel failed', error instanceof Error ? error.name : 'unknown')
        return { ok: false, text: 'It did not go through.' }
      }
    },
    reply: async (channel, text) => {
      if (channel === 'whatsapp') await whatsapp.deliver({ id: crypto.randomUUID(), kind: 'draft', full: text, safe: text, chips: [] }, 'full')
      else mailChat.postNote(text)
    },
    showDetails: (channel) => channel === 'notch' || requireServices().getSettings().whatsappContent === 'full',
    ttlMs: DRAFT_TTL_MS,
    now: () => Date.now(),
  })
  const approval = channelApproval
  const conversation = createChannelConversation({
    thread,
    agent: { start: (input, emit, options) => (agent ? agent.start(input, emit, options) : Promise.reject(new Error('no agent'))), cancel: () => agent?.cancel() },
    reply: async (channel, text) => {
      if (channel === 'whatsapp') await whatsapp.deliver({ id: crypto.randomUUID(), kind: 'draft', full: text, safe: text, chips: [] }, 'full')
    },
    content: () => requireServices().getSettings().whatsappContent,
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    setOrigin: (channel) => {
      turnOrigin = channel
    },
  })
  legal.router.onInbound((inbound) => {
    void (async () => {
      try {
        if ((await approval.handle(inbound)) !== 'ignored') return
        const owner = channelOwner()
        if (owner === undefined || inbound.from.replace(/\D/g, '') !== owner.replace(/\D/g, '')) return
        await conversation.handle(inbound)
      } catch (error) {
        console.error('[ultron] A channel message failed', error instanceof Error ? error.name : 'unknown')
      }
    })()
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
    onSorted: legal.hooks.onSorted,
    onAlert: legal.hooks.onAlert,
    afterLook: legal.hooks.afterLook,
    audit: (entry) => requireServices().recordAudit(entry),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    setTimer: (fn, ms) => setInterval(fn, ms),
    clearTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  })
  mailSuggestions.subscribe(mailChat.sync)
  const applyMailSetting = (): void => {
    if (isMailOn()) {
      mailWatcher?.start()
      mailSummaryTimer ??= setInterval(() => {
        // read first when a recap is due, so it covers what arrived while he was asleep
        void (legal.recapClock.isDue() && isMailActive() ? (mailWatcher?.readNow() ?? Promise.resolve()) : Promise.resolve()).then(() => legal.recapClock.tick())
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
      applyWhatsappSetting()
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
    whatsapp: {
      pair: () => (process.env.LEXIE_RELAY_URL === undefined ? Promise.resolve(undefined) : whatsappPairing.begin()),
      unpair: async () => {
        await whatsappPairing.unpair()
      },
    },
  })
  // Start listening on WhatsApp now if it was already connected
  applyWhatsappSetting()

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
  whatsappChannel?.stop()
  automations?.dispose()
  if (mailSummaryTimer !== undefined) clearInterval(mailSummaryTimer)
  agent?.cancel()
  askService.cancel()
  globalShortcut.unregisterAll()
  tray?.destroy()
})
