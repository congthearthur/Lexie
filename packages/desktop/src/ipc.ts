import type { ApprovalEvent, ApprovalState } from '@ultron/core'
import type { AwarenessView } from './awareness/view'
import type { PauseOption } from './awareness/pause'
import type { DaySummary } from './chat/daySummary'
import type { ChipId, ThreadMessage } from './chat/thread'
import type { NotchView } from './notch/view'
import type { ReviseRequest } from './approval/input'
import type { AskMessage } from './ask/controller'
import type { PermissionKind, PermissionSnapshot } from './permissions'
import type { PlatformId } from './platform'
import type { KeySource } from './services'
import type { Settings } from './store/settings'

export const CHANNELS = {
  askStart: 'ask:start',
  askCancel: 'ask:cancel',
  askEvent: 'ask:event',
  overlayEscape: 'overlay:escape',
  overlayResize: 'overlay:resize',
  approvalState: 'approval:state',
  approvalEvent: 'approval:event',
  approvalRevise: 'approval:revise',
  stateGet: 'app:state:get',
  settingsSave: 'app:settings:save',
  keySave: 'app:key:save',
  keyRemove: 'app:key:remove',
  permissionOpen: 'app:permission:open',
  awarenessState: 'app:awareness:state',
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
} as const

export type ReviseReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

/** What the preload script exposes to the overlay renderer as `window.ultron`. */
export interface UltronBridge {
  readonly ask: (id: string, text: string, includeScreen: boolean, forcePicture: boolean) => void
  readonly cancelAsk: () => void
  readonly onAskEvent: (listener: (message: AskMessage) => void) => () => void
  readonly overlayEscape: () => void
  readonly overlayResize: (height: number) => void
  readonly onApprovalState: (listener: (state: ApprovalState) => void) => () => void
  readonly approvalEvent: (id: string, event: ApprovalEvent) => void
  readonly revise: (request: ReviseRequest) => Promise<ReviseReply>
}

export interface AppState {
  readonly platform: PlatformId
  readonly settings: Settings
  readonly keySource: KeySource
  readonly secureStorageAvailable: boolean
  readonly month: string
  readonly spentUsd: number
  readonly permissions: PermissionSnapshot
}

export type ActionResult =
  | { readonly ok: true; readonly state: AppState }
  | { readonly ok: false; readonly reason: string }

/** What the preload script exposes to the main-window renderer as `window.ultronApp`. */
export interface AppBridge {
  readonly getState: () => Promise<AppState>
  readonly saveSettings: (patch: Partial<Settings>) => Promise<ActionResult>
  readonly saveApiKey: (key: string) => Promise<ActionResult>
  readonly removeApiKey: () => Promise<ActionResult>
  readonly openPermission: (kind: PermissionKind) => Promise<void>
  readonly getAwareness: () => Promise<AwarenessView>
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
}

/** The Home view's data. Kinds, outcomes, times and costs only. */
export interface DayReply extends DaySummary {
  readonly pausedUntil: number | null
}

/** Today's chat as the panel shows it. In memory only. */
export interface ThreadView {
  readonly messages: readonly ThreadMessage[]
}
