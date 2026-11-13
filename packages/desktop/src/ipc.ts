import type { ApprovalEvent } from '@ultron/core'
import type { NoticedStatus } from './automations/noticed'
import type { NoticedDetail, WatchersState } from './automations/service'
import type { AwarenessView } from './awareness/view'
import type { PauseOption } from './awareness/pause'
import type { DaySummary } from './chat/daySummary'
import type { ChipId, ThreadMessage } from './chat/thread'
import type { NotchView } from './notch/view'
import type { ReviseRequest } from './approval/input'
import type { PermissionKind, PermissionSnapshot } from './permissions'
import type { PlatformId } from './platform'
import type { KeySource } from './services'
import type { Settings } from './store/settings'

export const CHANNELS = {
  stateGet: 'app:state:get',
  settingsSave: 'app:settings:save',
  keySave: 'app:key:save',
  keyRemove: 'app:key:remove',
  whatsappPair: 'app:whatsapp:pair',
  whatsappUnpair: 'app:whatsapp:unpair',
  permissionOpen: 'app:permission:open',
  awarenessState: 'app:awareness:state',
  watchersState: 'watchers:state',
  watchersAddTemplate: 'watchers:add-template',
  watchersSaveRule: 'watchers:save-rule',
  watchersSetEnabled: 'watchers:set-enabled',
  watchersRemoveRule: 'watchers:remove-rule',
  watchersNoticed: 'watchers:noticed',
  watchersSetStatus: 'watchers:set-status',
  watchersClear: 'watchers:clear',
  watchersRun: 'watchers:run',
  watchersUndoList: 'watchers:undo-list',
  watchersUndo: 'watchers:undo',
  watchersSettings: 'watchers:settings',
  watchersAddFolder: 'watchers:add-folder',
  watchersRemoveFolder: 'watchers:remove-folder',
  watchersSentence: 'watchers:sentence',
  watchersOpened: 'watchers:opened',
  watchersTell: 'watchers:tell',
  notchView: 'notch:view',
  notchPointer: 'notch:pointer',
  notchClick: 'notch:click',
  notchReady: 'notch:ready',
  notchThread: 'notch:thread',
  notchChip: 'notch:chip',
  notchAsk: 'notch:ask',
  notchCancel: 'notch:cancel',
  notchEscape: 'notch:escape',
  notchPin: 'notch:pin',
  notchApproval: 'notch:approval',
  notchRevise: 'notch:revise',
  notchDay: 'notch:day',
  notchPause: 'notch:pause',
  notchResume: 'notch:resume',
  notchSettings: 'notch:settings',
  notchPoke: 'notch:poke',
  notchNoticeShown: 'notch:notice-shown',
  notchWake: 'notch:wake',
} as const

export type ReviseReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

export interface AppState {
  readonly platform: PlatformId
  readonly settings: Settings
  readonly keySource: KeySource
  readonly secureStorageAvailable: boolean
  readonly month: string
  readonly spentUsd: number
  readonly permissions: PermissionSnapshot
  /** The accounts in the Mail app (for the per-account switches); empty until Mail access is granted. */
  readonly mailAccounts: readonly { readonly id: string; readonly name: string; readonly address: string }[]
}

export type ActionResult =
  | { readonly ok: true; readonly state: AppState }
  | { readonly ok: false; readonly reason: string }

/** The answer to a change on the Watchers page: the page's new state, or why it was refused. */
export type WatchersReply =
  | { readonly ok: true; readonly state: WatchersState }
  | { readonly ok: false; readonly reason: string }

/** A rule drafted from a sentence: the rule to review and the same in plain words. Nothing is saved until the owner saves it. */
export type SentenceReply =
  | { readonly ok: true; readonly rule: Record<string, unknown>; readonly plain: string }
  | { readonly ok: false; readonly reason: string }

/** The Watchers page's side of `window.ultronApp`. */
export interface WatchersBridge {
  readonly state: () => Promise<WatchersState>
  readonly addTemplate: (id: string) => Promise<WatchersReply>
  readonly saveRule: (rule: Record<string, unknown>) => Promise<WatchersReply>
  readonly setEnabled: (id: string, enabled: boolean) => Promise<WatchersReply>
  readonly removeRule: (id: string) => Promise<WatchersReply>
  readonly noticedDetail: (id: string) => Promise<NoticedDetail | undefined>
  readonly setNoticedStatus: (id: string, status: NoticedStatus) => Promise<WatchersReply>
  readonly clearNoticed: () => Promise<WatchersReply>
  readonly runProposal: (id: string) => Promise<'done' | 'failed' | 'denied' | 'gone'>
  readonly undoList: () => Promise<readonly { readonly id: string; readonly label: string; readonly at: number; readonly count: number }[]>
  readonly undo: (id: string) => Promise<{ readonly restored: number; readonly skipped: number }>
  readonly saveSettings: (patch: { dailyTaps?: number; quietHours?: { start: string; end: string } | null }) => Promise<WatchersReply>
  /** Opens the folder picker (in the main process) and adds the chosen folder. */
  readonly addFolder: () => Promise<WatchersReply>
  readonly removeFolder: (path: string) => Promise<WatchersReply>
  readonly draftFromSentence: (sentence: string) => Promise<SentenceReply>
  /** "Tell Lexie": sends the text to the notch chat as if it was typed there. Resolves to why it could not. */
  readonly tell: (text: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>
  /** The notch's Open chip: show this noticed item. */
  readonly onOpenNoticed: (listener: (noticedId: string) => void) => () => void
}

/** What the preload script exposes to the main-window renderer as `window.ultronApp`. */
export interface AppBridge {
  readonly getState: () => Promise<AppState>
  readonly saveSettings: (patch: Partial<Settings>) => Promise<ActionResult>
  readonly saveApiKey: (key: string) => Promise<ActionResult>
  readonly removeApiKey: () => Promise<ActionResult>
  /** Starts connecting WhatsApp: resolves to the code to send from the owner's WhatsApp to Lexie's number. */
  readonly whatsappPair: () => Promise<{ readonly ok: true; readonly code: string } | { readonly ok: false; readonly reason: string }>
  readonly whatsappUnpair: () => Promise<ActionResult>
  readonly openPermission: (kind: PermissionKind) => Promise<void>
  readonly getAwareness: () => Promise<AwarenessView>
  readonly watchers: WatchersBridge
}

/** Pointer position relative to the head in the notch, each axis in -1..1; null when lost. */
export type NotchPointer = { readonly dx: number; readonly dy: number } | null

/** What the notch preload exposes as `window.notch`. Only view state goes in, only clicks come out. */
export interface NotchBridge {
  readonly onView: (listener: (view: NotchView) => void) => () => void
  readonly onPointer: (listener: (offset: NotchPointer) => void) => () => void
  readonly onThread: (listener: (thread: ThreadView) => void) => () => void
  readonly click: () => void
  readonly ready: () => void
  readonly chip: (messageId: string, chip: ChipId) => void
  readonly ask: (id: string, text: string, includeScreen: boolean, forcePicture: boolean) => void
  readonly cancelAsk: () => void
  readonly escape: () => void
  readonly togglePin: () => void
  /** An answer to the approval card with this proposal id. The gate validates it again. */
  readonly approvalEvent: (id: string, event: ApprovalEvent) => void
  readonly revise: (request: ReviseRequest) => Promise<ReviseReply>
  /** Home: what he did today, and until when the user's pause lasts. */
  readonly getDay: () => Promise<DayReply>
  readonly pause: (option: PauseOption) => void
  readonly resume: () => void
  readonly openSettings: () => void
  /** Three quick clicks on his head. */
  readonly poke: () => void
  /** The first hello has been on screen in the open panel long enough to be read. */
  readonly noticeShown: () => void
  /** Three quick clicks on the sleeping bar: turn awareness on for good. */
  readonly wake: () => void
}

/** The Home view's data. Kinds, outcomes, times and costs only. */
export interface DayReply extends DaySummary {
  readonly pausedUntil: number | null
}

/** Today's chat as the panel shows it. In memory only. */
export interface ThreadView {
  readonly messages: readonly ThreadMessage[]
}
