import { ipcMain, shell, systemPreferences, type IpcMainInvokeEvent } from 'electron'
import type { AwarenessView } from './awareness/view'
import { CHANNELS, type ActionResult, type AppState } from './ipc'
import {
  mapMediaStatus,
  permissionSettingsUrl,
  type PermissionKind,
  type PermissionStatus,
  type PermissionSnapshot,
} from './permissions'
import type { PlatformId } from './platform'
import type { Services } from './services'
import { applySettingsPatch, type Settings } from './store/settings'
import { monthKey } from './store/spend'

const PERMISSION_KINDS: readonly PermissionKind[] = ['screen', 'microphone', 'accessibility', 'reminders', 'calendar', 'mail']
const HOTKEY_IN_USE = 'That shortcut is already used by another app. Try a different one.'

export interface AppIpcDeps {
  readonly services: Services
  readonly platformId: PlatformId
  readonly isFromMainWindow: (senderId: number) => boolean
  /** Returns false if the OS refused the shortcut; the old one stays active. */
  readonly rebindHotkey: (hotkey: string) => boolean
  readonly onKeyChanged: () => void
  /** Called with the saved settings after every successful settings change. */
  readonly onSettingsChanged: (settings: Settings) => void
  readonly getAwareness: () => AwarenessView
  /** Asks the native helper whether Reminders access was granted. */
  readonly readRemindersStatus: () => Promise<PermissionStatus>
  /** Asks the native helper whether Calendar access was granted. */
  readonly readCalendarStatus: () => Promise<PermissionStatus>
  /** Asks the native helper whether Lexie may control Mail (unknown while Mail is not running). */
  readonly readMailStatus: () => Promise<PermissionStatus>
  /** The accounts in the Mail app; empty when Mail access is not granted. */
  readonly readMailAccounts: () => Promise<AppState['mailAccounts']>
  /** Connecting and disconnecting WhatsApp. Absent until the channel is wired. */
  readonly whatsapp?: {
    readonly pair: () => Promise<{ readonly code: string } | undefined>
    readonly unpair: () => Promise<void>
  }
}

async function readPermissions(
  platformId: PlatformId,
  readRemindersStatus: () => Promise<PermissionStatus>,
  readCalendarStatus: () => Promise<PermissionStatus>,
  readMailStatus: () => Promise<PermissionStatus>,
): Promise<PermissionSnapshot> {
  if (platformId !== 'macos') {
    return { screen: 'unknown', microphone: 'unknown', accessibility: 'unknown', reminders: 'unknown', calendar: 'unknown', mail: 'unknown' }
  }
  return {
    screen: mapMediaStatus(systemPreferences.getMediaAccessStatus('screen')),
    microphone: mapMediaStatus(systemPreferences.getMediaAccessStatus('microphone')),
    accessibility: systemPreferences.isTrustedAccessibilityClient(false) ? 'granted' : 'denied',
    reminders: await readRemindersStatus(),
    calendar: await readCalendarStatus(),
    mail: await readMailStatus(),
  }
}

const isPermissionKind = (value: unknown): value is PermissionKind =>
  typeof value === 'string' && (PERMISSION_KINDS as readonly string[]).includes(value)

function pickSettingsPatch(payload: unknown): Partial<Settings> {
  if (typeof payload !== 'object' || payload === null) return {}
  const { hotkey, monthlyCapUsd, screenExclusions, awarenessChoice, calendarSuggestions, mailSorting, summaryTimes, recapOvernightFrom, recapWhere, alertWhere, whatsappEnabled, whatsappContent, waitOthersDays, mailAccountsOff, automationDailyTaps, automationQuietHours, fileFolders } = payload as Record<string, unknown>
  return {
    ...(typeof hotkey === 'string' ? { hotkey } : {}),
    ...(typeof monthlyCapUsd === 'number' ? { monthlyCapUsd } : {}),
    ...(Array.isArray(screenExclusions) && screenExclusions.every((rule) => typeof rule === 'string')
      ? { screenExclusions: screenExclusions as string[] }
      : {}),
    ...(awarenessChoice === 'on' || awarenessChoice === 'off' || awarenessChoice === 'unset'
      ? { awarenessChoice }
      : {}),
    ...(typeof calendarSuggestions === 'boolean' ? { calendarSuggestions } : {}),
    ...(typeof mailSorting === 'boolean' ? { mailSorting } : {}),
    ...(Array.isArray(summaryTimes) && summaryTimes.every((time) => typeof time === 'string') ? { summaryTimes: summaryTimes as string[] } : {}),
    ...(typeof recapOvernightFrom === 'string' ? { recapOvernightFrom } : {}),
    ...(typeof recapWhere === 'string' ? { recapWhere: recapWhere as Settings['recapWhere'] } : {}),
    ...(typeof alertWhere === 'string' ? { alertWhere: alertWhere as Settings['alertWhere'] } : {}),
    ...(typeof whatsappEnabled === 'boolean' ? { whatsappEnabled } : {}),
    ...(typeof whatsappContent === 'string' ? { whatsappContent: whatsappContent as Settings['whatsappContent'] } : {}),
    // whatsappOwner is only ever set by the pairing in the main process, never by the window
    ...(typeof waitOthersDays === 'number' ? { waitOthersDays } : {}),
    ...(Array.isArray(mailAccountsOff) && mailAccountsOff.every((id) => typeof id === 'string') ? { mailAccountsOff: mailAccountsOff as string[] } : {}),
    ...(automationDailyTaps !== undefined ? { automationDailyTaps: automationDailyTaps as number } : {}),
    ...(automationQuietHours !== undefined ? { automationQuietHours: automationQuietHours as Settings['automationQuietHours'] } : {}),
    ...(Array.isArray(fileFolders) && fileFolders.every((folder) => typeof folder === 'string') ? { fileFolders: fileFolders as string[] } : {}),
  }
}

export function registerAppIpc(deps: AppIpcDeps): void {
  const { services } = deps

  const state = async (): Promise<AppState> => ({
    platform: deps.platformId,
    settings: services.getSettings(),
    keySource: services.keySource(),
    secureStorageAvailable: services.secureStorageAvailable(),
    month: monthKey(new Date()),
    spentUsd: services.spentThisMonth(),
    permissions: await readPermissions(deps.platformId, deps.readRemindersStatus, deps.readCalendarStatus, deps.readMailStatus),
    mailAccounts: await deps.readMailAccounts(),
  })

  const guarded =
    <Args extends unknown[], Out>(handler: (...args: Args) => Out) =>
    (event: IpcMainInvokeEvent, ...args: Args): Out => {
      if (!deps.isFromMainWindow(event.sender.id)) throw new Error('Forbidden')
      return handler(...args)
    }

  ipcMain.handle(CHANNELS.stateGet, guarded((): Promise<AppState> => state()))
  ipcMain.handle(CHANNELS.awarenessState, guarded((): AwarenessView => deps.getAwareness()))

  ipcMain.handle(
    CHANNELS.settingsSave,
    guarded(async (payload: unknown): Promise<ActionResult> => {
      const patch = pickSettingsPatch(payload)
      const current = services.getSettings()
      const checked = applySettingsPatch(current, patch)
      if (!checked.ok) return checked
      if (checked.value.hotkey !== current.hotkey && !deps.rebindHotkey(checked.value.hotkey)) {
        return { ok: false, reason: HOTKEY_IN_USE }
      }
      const saved = services.updateSettings(patch)
      if (!saved.ok) return saved
      deps.onSettingsChanged(saved.value)
      return { ok: true, state: await state() }
    }),
  )

  ipcMain.handle(
    CHANNELS.whatsappPair,
    guarded(async () => {
      if (deps.whatsapp === undefined) return { ok: false as const, reason: 'WhatsApp is not set up on this Mac yet.' }
      const started = await deps.whatsapp.pair()
      return started === undefined ? { ok: false as const, reason: 'I could not reach the WhatsApp service. Try again in a moment.' } : { ok: true as const, code: started.code }
    }),
  )

  ipcMain.handle(
    CHANNELS.whatsappUnpair,
    guarded(async (): Promise<ActionResult> => {
      await deps.whatsapp?.unpair()
      return { ok: true, state: await state() }
    }),
  )

  ipcMain.handle(
    CHANNELS.keySave,
    guarded(async (key: unknown): Promise<ActionResult> => {
      if (typeof key !== 'string') return { ok: false, reason: 'Enter your API key.' }
      const saved = services.saveApiKey(key)
      if (!saved.ok) return saved
      deps.onKeyChanged()
      return { ok: true, state: await state() }
    }),
  )

  ipcMain.handle(
    CHANNELS.keyRemove,
    guarded(async (): Promise<ActionResult> => {
      services.removeApiKey()
      deps.onKeyChanged()
      return { ok: true, state: await state() }
    }),
  )

  ipcMain.handle(
    CHANNELS.permissionOpen,
    guarded(async (kind: unknown): Promise<void> => {
      if (isPermissionKind(kind)) await shell.openExternal(permissionSettingsUrl(kind))
    }),
  )
}
