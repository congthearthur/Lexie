import { describe, expect, test } from 'vitest'
import { getPlatform } from '../src/platform'

describe('getPlatform', () => {
  test('maps darwin to the macOS platform with Cmd+Shift+Space as the hotkey', () => {
    const platform = getPlatform('darwin')
    expect(platform.id).toBe('macos')
    expect(platform.quickAskHotkey).toBe('Command+Shift+Space')
  })

  test('maps win32 to Windows with Ctrl+Shift+Space as the hotkey', () => {
    const platform = getPlatform('win32')
    expect(platform.id).toBe('windows')
    expect(platform.quickAskHotkey).toBe('Control+Shift+Space')
  })

  test('maps linux to Linux with Ctrl+Shift+Space as the hotkey', () => {
    expect(getPlatform('linux').quickAskHotkey).toBe('Control+Shift+Space')
  })

  test.each(['darwin', 'win32', 'linux'])(
    'uses a layout-independent key (no punctuation) on %s',
    (nodePlatform) => {
      const key = getPlatform(nodePlatform).quickAskHotkey.split('+').pop()
      expect(key).toMatch(/^[A-Za-z0-9]+$/)
    },
  )

  test('throws a clear error for an unsupported platform', () => {
    expect(() => getPlatform('freebsd')).toThrow(/unsupported platform/i)
  })

  test('only macOS keeps the app alive after the last window closes', () => {
    expect(getPlatform('darwin').quitWhenAllWindowsClosed).toBe(false)
    expect(getPlatform('win32').quitWhenAllWindowsClosed).toBe(true)
  })
})
