import { describe, expect, test } from 'vitest'
import {
  applySettingsPatch,
  parseSettings,
  validateHotkey,
  type Settings,
} from '../src/store/settings'

const defaults: Settings = { hotkey: 'Command+Shift+Space', monthlyCapUsd: 10 }

describe('validateHotkey', () => {
  test.each(['Command+Shift+Space', 'Control+Alt+U', 'Alt+Space', 'Command+Shift+F5'])(
    'accepts %s',
    (hotkey) => expect(validateHotkey(hotkey)).toEqual({ ok: true }),
  )

  test('rejects a key with no modifier', () => {
    expect(validateHotkey('Space').ok).toBe(false)
  })

  test('rejects punctuation keys, which move between keyboard layouts', () => {
    const result = validateHotkey('Command+/')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.reason).toMatch(/layout/i)
  })

  test('rejects an unknown modifier and an empty string', () => {
    expect(validateHotkey('Hyper+U').ok).toBe(false)
    expect(validateHotkey('').ok).toBe(false)
  })

  test('rejects a combination with only modifiers', () => {
    expect(validateHotkey('Command+Shift').ok).toBe(false)
  })
})

describe('parseSettings', () => {
  test('returns the defaults for anything that is not an object', () => {
    expect(parseSettings(null, defaults)).toEqual(defaults)
    expect(parseSettings('x', defaults)).toEqual(defaults)
  })

  test('keeps valid stored values', () => {
    expect(parseSettings({ hotkey: 'Alt+Space', monthlyCapUsd: 25 }, defaults)).toEqual({
      hotkey: 'Alt+Space',
      monthlyCapUsd: 25,
    })
  })

  test('falls back per field when a stored value is invalid', () => {
    expect(parseSettings({ hotkey: 'Command+/', monthlyCapUsd: -5 }, defaults)).toEqual(defaults)
  })
})

describe('applySettingsPatch', () => {
  test('returns a new settings object with the patch applied', () => {
    const result = applySettingsPatch(defaults, { monthlyCapUsd: 20 })
    expect(result).toEqual({ ok: true, value: { hotkey: defaults.hotkey, monthlyCapUsd: 20 } })
    expect(defaults.monthlyCapUsd).toBe(10)
  })

  test('rejects an invalid hotkey with a reason', () => {
    const result = applySettingsPatch(defaults, { hotkey: 'Command+/' })
    expect(result.ok).toBe(false)
  })

  test.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 10_001, '5'])(
    'rejects the invalid cap %s',
    (cap) => {
      expect(applySettingsPatch(defaults, { monthlyCapUsd: cap as number }).ok).toBe(false)
    },
  )

  test('ignores unknown keys', () => {
    const result = applySettingsPatch(defaults, { evil: true } as never)
    expect(result).toEqual({ ok: true, value: defaults })
  })
})
