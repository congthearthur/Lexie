import { describe, expect, test } from 'vitest'
import {
  mapMediaStatus,
  permissionSettingsUrl,
  summarisePermissions,
  type PermissionSnapshot,
} from '../src/permissions'

describe('mapMediaStatus', () => {
  test.each([
    ['granted', 'granted'],
    ['denied', 'denied'],
    ['restricted', 'restricted'],
    ['not-determined', 'not-determined'],
    ['something-new', 'unknown'],
  ] as const)('maps %s to %s', (raw, expected) => {
    expect(mapMediaStatus(raw)).toBe(expected)
  })
})

describe('permissionSettingsUrl', () => {
  test('points at the matching macOS Privacy pane', () => {
    expect(permissionSettingsUrl('screen')).toBe(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    )
    expect(permissionSettingsUrl('microphone')).toContain('Privacy_Microphone')
    expect(permissionSettingsUrl('accessibility')).toContain('Privacy_Accessibility')
    expect(permissionSettingsUrl('reminders')).toContain('Privacy_Reminders')
    expect(permissionSettingsUrl('calendar')).toContain('Privacy_Calendars')
    expect(permissionSettingsUrl('mail')).toContain('Privacy_Automation')
  })
})

describe('summarisePermissions', () => {
  const all = (status: PermissionSnapshot['screen']): PermissionSnapshot => ({
    screen: status,
    microphone: status,
    accessibility: status,
    reminders: status,
    calendar: status,
    mail: status,
  })

  test('lists nothing to fix when everything is granted', () => {
    expect(summarisePermissions(all('granted')).needsAttention).toEqual([])
  })

  test('lists every permission that is not granted', () => {
    expect(summarisePermissions(all('denied')).needsAttention).toEqual([
      'screen',
      'microphone',
      'accessibility',
      'reminders',
      'calendar',
      'mail',
    ])
  })

  test('does not mutate the snapshot', () => {
    const snapshot = all('denied')
    summarisePermissions(snapshot)
    expect(snapshot).toEqual(all('denied'))
  })
})
