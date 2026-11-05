import { describe, expect, test } from 'vitest'
import {
  applySettingsPatch,
  AWARENESS_DEFAULT_ON,
  isAwarenessOn,
  isNoticePending,
  parseSettings,
  validateHotkey,
  type Settings,
} from '../src/store/settings'

const defaults: Settings = {
  hotkey: 'Command+Shift+Space',
  monthlyCapUsd: 10,
  screenExclusions: [],
  awarenessChoice: 'unset',
  awarenessNoticeSeen: false,
  calendarSuggestions: false,
  mailSorting: false,
  summaryTimes: ['08:00', '18:00'],
  mailAccountsOff: [],
}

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
      screenExclusions: [],
      awarenessChoice: 'unset',
      awarenessNoticeSeen: false,
      calendarSuggestions: false,
      mailSorting: false,
      summaryTimes: ['08:00', '18:00'],
      mailAccountsOff: [],
    })
  })

  test('falls back per field when a stored value is invalid', () => {
    expect(parseSettings({ hotkey: 'Command+/', monthlyCapUsd: -5 }, defaults)).toEqual(defaults)
  })
})

describe('applySettingsPatch', () => {
  test('returns a new settings object with the patch applied', () => {
    const result = applySettingsPatch(defaults, { monthlyCapUsd: 20 })
    expect(result).toEqual({ ok: true, value: { ...defaults, monthlyCapUsd: 20 } })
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

describe('screenExclusions', () => {
  test('loads as an empty list when an older settings file lacks the field', () => {
    expect(parseSettings({ hotkey: 'Alt+Space', monthlyCapUsd: 3 }, defaults).screenExclusions).toEqual([])
  })

  test('falls back to an empty list for a damaged field', () => {
    for (const bad of ['1password', 5, [1, 2], { a: 1 }]) {
      expect(parseSettings({ screenExclusions: bad }, defaults).screenExclusions).toEqual([])
    }
  })

  test('stores rules trimmed and lowercased, without empties or duplicates', () => {
    const result = applySettingsPatch(defaults, {
      screenExclusions: [' 1Password ', 'bank.example.com', '', '   ', '1PASSWORD'],
    })
    expect(result).toEqual({
      ok: true,
      value: { ...defaults, screenExclusions: ['1password', 'bank.example.com'] },
    })
  })

  test('rejects more than 50 rules or a rule over 100 characters with a readable reason', () => {
    const many = applySettingsPatch(defaults, { screenExclusions: Array.from({ length: 51 }, (_, i) => `app${i}`) })
    expect(many.ok === false && many.reason).toMatch(/50/)
    const long = applySettingsPatch(defaults, { screenExclusions: ['x'.repeat(101)] })
    expect(long.ok === false && long.reason).toMatch(/100/)
  })

  test('keeps the existing rules when a patch does not mention them', () => {
    const current = { ...defaults, screenExclusions: ['slack'] }
    const result = applySettingsPatch(current, { monthlyCapUsd: 5 })
    expect(result.ok && result.value.screenExclusions).toEqual(['slack'])
  })

  test('turns pasted web addresses into the bare host so they can actually match', () => {
    const result = applySettingsPatch(defaults, {
      screenExclusions: [
        'https://Bank.Example.com/login?x=1',
        'bank.other.com/',
        'www.bank.com',
        'http://localhost:3000/app',
        'Google Chrome',
      ],
    })
    expect(result.ok && result.value.screenExclusions).toEqual([
      'bank.example.com',
      'bank.other.com',
      'bank.com',
      'localhost',
      'google chrome',
    ])
  })

  test('keeps app names with spaces untouched apart from case', () => {
    const result = applySettingsPatch(defaults, { screenExclusions: ['  Microsoft Teams  '] })
    expect(result.ok && result.value.screenExclusions).toEqual(['microsoft teams'])
  })
})

describe('awarenessChoice', () => {
  test('defaults to unset and is stored explicitly when the user chooses', () => {
    expect(applySettingsPatch(defaults, { awarenessChoice: 'on' }).ok).toBe(true)
    const on = applySettingsPatch(defaults, { awarenessChoice: 'on' })
    expect(on.ok && on.value.awarenessChoice).toBe('on')
    const off = applySettingsPatch(defaults, { awarenessChoice: 'off' })
    expect(off.ok && off.value.awarenessChoice).toBe('off')
  })

  test('keeps unset when another setting is saved, so a later default can still apply', () => {
    const result = applySettingsPatch(defaults, { monthlyCapUsd: 5 })
    expect(result.ok && result.value.awarenessChoice).toBe('unset')
  })

  test('loads older files without the field as the default and ignores bad values', () => {
    expect(parseSettings({ hotkey: 'Alt+Space' }, defaults).awarenessChoice).toBe('unset')
    for (const bad of ['maybe', 5, null, true]) {
      expect(parseSettings({ awarenessChoice: bad }, defaults).awarenessChoice).toBe('unset')
    }
    expect(parseSettings({ awarenessChoice: 'on' }, defaults).awarenessChoice).toBe('on')
  })

  test('rejects an unknown choice in a patch', () => {
    expect(applySettingsPatch(defaults, { awarenessChoice: 'sometimes' as never }).ok).toBe(false)
  })

  test('an explicit choice wins whatever the notice flag says', () => {
    for (const seen of [false, true]) {
      expect(isAwarenessOn({ awarenessChoice: 'on', awarenessNoticeSeen: seen })).toBe(true)
      expect(isAwarenessOn({ awarenessChoice: 'off', awarenessNoticeSeen: seen })).toBe(false)
    }
  })

  test('unset is on only after the first hello has been shown (nothing is read before it)', () => {
    expect(AWARENESS_DEFAULT_ON).toBe(true)
    expect(isAwarenessOn({ awarenessChoice: 'unset', awarenessNoticeSeen: false })).toBe(false)
    expect(isAwarenessOn({ awarenessChoice: 'unset', awarenessNoticeSeen: true })).toBe(true)
  })

  test('the notice is pending only for someone who has not chosen and has not seen it', () => {
    expect(isNoticePending({ awarenessChoice: 'unset', awarenessNoticeSeen: false })).toBe(true)
    expect(isNoticePending({ awarenessChoice: 'unset', awarenessNoticeSeen: true })).toBe(false)
    expect(isNoticePending({ awarenessChoice: 'on', awarenessNoticeSeen: false })).toBe(false)
    expect(isNoticePending({ awarenessChoice: 'off', awarenessNoticeSeen: false })).toBe(false)
  })
})

describe('awarenessNoticeSeen', () => {
  test('loads older files without the field as not seen, and ignores bad values', () => {
    expect(parseSettings({ hotkey: 'Alt+Space' }, defaults).awarenessNoticeSeen).toBe(false)
    for (const bad of ['yes', 1, null, []]) expect(parseSettings({ awarenessNoticeSeen: bad }, defaults).awarenessNoticeSeen).toBe(false)
    expect(parseSettings({ awarenessNoticeSeen: true }, defaults).awarenessNoticeSeen).toBe(true)
  })

  test('is saved when patched, and refused when it is not a yes or no', () => {
    const seen = applySettingsPatch(defaults, { awarenessNoticeSeen: true })
    expect(seen.ok && seen.value.awarenessNoticeSeen).toBe(true)
    expect(applySettingsPatch(defaults, { awarenessNoticeSeen: 'yes' as never }).ok).toBe(false)
  })

  test('saving other settings changes neither the choice nor the flag', () => {
    const result = applySettingsPatch({ ...defaults, awarenessNoticeSeen: true }, { hotkey: 'Alt+Space', monthlyCapUsd: 3 })
    expect(result.ok && [result.value.awarenessChoice, result.value.awarenessNoticeSeen]).toEqual(['unset', true])
    const pending = applySettingsPatch(defaults, { monthlyCapUsd: 3 })
    expect(pending.ok && [pending.value.awarenessChoice, pending.value.awarenessNoticeSeen]).toEqual(['unset', false])
  })
})

describe('calendarSuggestions', () => {
  test('is off by default: older files without the field load as off, and bad values are ignored', () => {
    expect(parseSettings({ hotkey: defaults.hotkey }, defaults).calendarSuggestions).toBe(false)
    expect(parseSettings({ calendarSuggestions: 'yes' }, defaults).calendarSuggestions).toBe(false)
    expect(parseSettings({ calendarSuggestions: true }, defaults).calendarSuggestions).toBe(true)
  })

  test('is saved when patched, and refused when it is not a yes or no', () => {
    const turnedOn = applySettingsPatch(defaults, { calendarSuggestions: true })
    expect(turnedOn.ok && turnedOn.value.calendarSuggestions).toBe(true)
    expect(applySettingsPatch(defaults, { calendarSuggestions: 'yes' as unknown as boolean }).ok).toBe(false)
  })

  test('saving other settings leaves the switch as it was', () => {
    const on = { ...defaults, calendarSuggestions: true }
    const next = applySettingsPatch(on, { monthlyCapUsd: 20 })
    expect(next.ok && next.value.calendarSuggestions).toBe(true)
  })
})

describe('mail settings', () => {
  test('sorting is off by default and the summaries are at 08:00 and 18:00; bad stored values fall back', () => {
    const parsed = parseSettings({ hotkey: defaults.hotkey }, defaults)
    expect([parsed.mailSorting, parsed.summaryTimes, parsed.mailAccountsOff]).toEqual([false, ['08:00', '18:00'], []])
    const bad = parseSettings({ mailSorting: 'yes', summaryTimes: ['25:00'], mailAccountsOff: [1] }, defaults)
    expect([bad.mailSorting, bad.summaryTimes, bad.mailAccountsOff]).toEqual([false, ['08:00', '18:00'], []])
    expect(parseSettings({ mailSorting: true, summaryTimes: ['07:30'], mailAccountsOff: ['acc1'] }, defaults)).toMatchObject({ mailSorting: true, summaryTimes: ['07:30'], mailAccountsOff: ['acc1'] })
  })

  test('the switch must be a yes or no', () => {
    const on = applySettingsPatch(defaults, { mailSorting: true })
    expect(on.ok && on.value.mailSorting).toBe(true)
    expect(applySettingsPatch(defaults, { mailSorting: 'yes' as unknown as boolean }).ok).toBe(false)
  })

  test('summary times are HH:mm, between one and four, with no repeats, and are kept in order', () => {
    const ok = applySettingsPatch(defaults, { summaryTimes: ['18:30', '07:00'] })
    expect(ok.ok && ok.value.summaryTimes).toEqual(['07:00', '18:30'])
    for (const times of [[], ['8:00'], ['24:00'], ['08:60'], ['08:00', '08:00'], ['01:00', '02:00', '03:00', '04:00', '05:00']]) {
      expect(applySettingsPatch(defaults, { summaryTimes: times }).ok).toBe(false)
    }
  })

  test('accounts that are switched off are a short list of ids', () => {
    expect(applySettingsPatch(defaults, { mailAccountsOff: ['acc1'] }).ok).toBe(true)
    expect(applySettingsPatch(defaults, { mailAccountsOff: [7 as unknown as string] }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { mailAccountsOff: Array.from({ length: 51 }, (_, i) => `a${i}`) }).ok).toBe(false)
  })

  test('saving other settings leaves them as they were', () => {
    const set = { ...defaults, mailSorting: true, summaryTimes: ['07:00'], mailAccountsOff: ['acc1'] }
    const next = applySettingsPatch(set, { monthlyCapUsd: 20 })
    expect(next.ok && [next.value.mailSorting, next.value.summaryTimes, next.value.mailAccountsOff]).toEqual([true, ['07:00'], ['acc1']])
  })
})
