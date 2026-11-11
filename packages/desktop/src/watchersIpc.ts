import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { parseTell, parseEnabled, parseFolderPath, parseId, parseRulePayload, parseSettingsPatch, parseStatus, type Parsed } from './automations/ipcInput'
import type { AutomationService } from './automations/service'
import { CHANNELS, type SentenceReply, type WatchersReply } from './ipc'

export interface WatchersIpcDeps {
  readonly service: AutomationService
  readonly isFromMainWindow: (senderId: number) => boolean
  readonly getWindow: () => BrowserWindow | undefined
  /** Turns a sentence into a draft rule (Task 18). Absent: the box is off. */
  /** Sends text to the notch chat as if typed there. */
  readonly tell?: (text: string) => void
  readonly draftFromSentence?: (sentence: string) => Promise<SentenceReply>
}

const MAX_SENTENCE = 400

/** The Watchers page's side of the app bridge. Every payload is checked again here; only the main window may call. */
export function registerWatchersIpc(deps: WatchersIpcDeps): void {
  const { service } = deps
  const reply = (): WatchersReply => ({ ok: true, state: service.state() })
  const refuse = (parsed: Extract<Parsed<unknown>, { ok: false }>): WatchersReply => ({ ok: false, reason: parsed.reason })

  const guarded =
    <Args extends unknown[], Out>(handler: (...args: Args) => Out) =>
    (event: IpcMainInvokeEvent, ...args: Args): Out => {
      if (!deps.isFromMainWindow(event.sender.id)) throw new Error('Forbidden')
      return handler(...args)
    }

  ipcMain.handle(CHANNELS.watchersState, guarded(() => service.state()))
  ipcMain.handle(CHANNELS.watchersAddTemplate, guarded((id: unknown): WatchersReply => {
    const parsed = parseId(id)
    if (!parsed.ok) return refuse(parsed)
    const added = service.addTemplate(parsed.value)
    return added.ok ? reply() : { ok: false, reason: added.reason }
  }))
  ipcMain.handle(CHANNELS.watchersSaveRule, guarded((raw: unknown): WatchersReply => {
    const parsed = parseRulePayload(raw)
    if (!parsed.ok) return refuse(parsed)
    const saved = service.saveRule(parsed.value)
    return saved.ok ? reply() : { ok: false, reason: saved.reason }
  }))
  ipcMain.handle(CHANNELS.watchersSetEnabled, guarded((payload: unknown): WatchersReply => {
    const parsed = parseEnabled(payload)
    if (!parsed.ok) return refuse(parsed)
    service.setEnabled(parsed.value.id, parsed.value.enabled)
    return reply()
  }))
  ipcMain.handle(CHANNELS.watchersRemoveRule, guarded((id: unknown): WatchersReply => {
    const parsed = parseId(id)
    if (!parsed.ok) return refuse(parsed)
    service.removeRule(parsed.value)
    return reply()
  }))
  ipcMain.handle(CHANNELS.watchersNoticed, guarded((id: unknown) => {
    const parsed = parseId(id)
    return parsed.ok ? service.noticedDetail(parsed.value) : undefined
  }))
  ipcMain.handle(CHANNELS.watchersSetStatus, guarded((payload: unknown): WatchersReply => {
    const parsed = parseStatus(payload)
    if (!parsed.ok) return refuse(parsed)
    service.setNoticedStatus(parsed.value.id, parsed.value.status)
    return reply()
  }))
  ipcMain.handle(CHANNELS.watchersClear, guarded((): WatchersReply => {
    service.clearNoticed()
    return reply()
  }))
  ipcMain.handle(CHANNELS.watchersRun, guarded(async (id: unknown) => {
    const parsed = parseId(id)
    return parsed.ok ? service.runProposal(parsed.value) : ('gone' as const)
  }))
  ipcMain.handle(CHANNELS.watchersUndoList, guarded(() => service.undoList()))
  ipcMain.handle(CHANNELS.watchersUndo, guarded(async (id: unknown) => {
    const parsed = parseId(id)
    return parsed.ok ? service.undo(parsed.value) : { restored: 0, skipped: 0 }
  }))
  ipcMain.handle(CHANNELS.watchersSettings, guarded((payload: unknown): WatchersReply => {
    const parsed = parseSettingsPatch(payload)
    if (!parsed.ok) return refuse(parsed)
    const saved = service.setSettings(parsed.value)
    return saved.ok ? reply() : { ok: false, reason: saved.reason }
  }))
  ipcMain.handle(CHANNELS.watchersAddFolder, guarded(async (): Promise<WatchersReply> => {
    const window = deps.getWindow()
    const chosen = await (window
      ? dialog.showOpenDialog(window, { title: 'Choose a folder for Lexie to look at', properties: ['openDirectory'] })
      : dialog.showOpenDialog({ title: 'Choose a folder for Lexie to look at', properties: ['openDirectory'] }))
    const path = chosen.filePaths[0]
    if (chosen.canceled || path === undefined) return reply()
    const added = service.addFolder(path)
    return added.ok ? reply() : { ok: false, reason: added.reason }
  }))
  ipcMain.handle(CHANNELS.watchersRemoveFolder, guarded((path: unknown): WatchersReply => {
    const parsed = parseFolderPath(path)
    if (!parsed.ok) return refuse(parsed)
    service.removeFolder(parsed.value)
    return reply()
  }))
  ipcMain.handle(CHANNELS.watchersTell, guarded((text: unknown): { ok: true } | { ok: false; reason: string } => {
    const parsed = parseTell(text)
    if (!parsed.ok) return { ok: false, reason: parsed.reason }
    if (!deps.tell) return { ok: false, reason: 'Lexie is not ready to chat yet.' }
    deps.tell(parsed.value)
    return { ok: true }
  }))
  ipcMain.handle(CHANNELS.watchersSentence, guarded(async (sentence: unknown): Promise<SentenceReply> => {
    if (typeof sentence !== 'string' || sentence.trim() === '' || sentence.length > MAX_SENTENCE) return { ok: false, reason: `Describe it in a sentence of up to ${MAX_SENTENCE} characters.` }
    if (!deps.draftFromSentence) return { ok: false, reason: 'Describing a rule in words is not available yet.' }
    return deps.draftFromSentence(sentence.trim())
  }))
}
