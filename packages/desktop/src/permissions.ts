export type PermissionKind = 'screen' | 'microphone' | 'accessibility' | 'reminders' | 'calendar' | 'mail'

export type PermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'

export type PermissionSnapshot = Readonly<Record<PermissionKind, PermissionStatus>>

const KNOWN: ReadonlySet<string> = new Set(['granted', 'denied', 'not-determined', 'restricted'])

export function mapMediaStatus(raw: string): PermissionStatus {
  return KNOWN.has(raw) ? (raw as PermissionStatus) : 'unknown'
}

const SETTINGS_URLS: Readonly<Record<PermissionKind, string>> = {
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  reminders: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders',
  calendar: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
  mail: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
}

/** Fixed deep links only; never built from renderer input. */
export const permissionSettingsUrl = (kind: PermissionKind): string => SETTINGS_URLS[kind]

export function summarisePermissions(snapshot: PermissionSnapshot): {
  readonly needsAttention: readonly PermissionKind[]
} {
  const kinds: readonly PermissionKind[] = ['screen', 'microphone', 'accessibility', 'reminders', 'calendar', 'mail']
  return { needsAttention: kinds.filter((kind) => snapshot[kind] !== 'granted') }
}
