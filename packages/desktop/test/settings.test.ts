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
  summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3,
  mailAccountsOff: [],
  automationDailyTaps: 5,
  automationQuietHours: null,
  fileFolders: [],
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
      summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3,
      mailAccountsOff: [],
      automationDailyTaps: 5,
      automationQuietHours: null,
      fileFolders: [],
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
    expect([parsed.mailSorting, parsed.summaryTimes, parsed.mailAccountsOff]).toEqual([false, ['08:00', '13:00'], []])
    const bad = parseSettings({ mailSorting: 'yes', summaryTimes: ['25:00'], mailAccountsOff: [1] }, defaults)
    expect([bad.mailSorting, bad.summaryTimes, bad.mailAccountsOff]).toEqual([false, ['08:00', '13:00'], []])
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

describe('automation settings', () => {
  test('stored values are read leniently: bad or missing ones fall back to the defaults', () => {
    const parsed = parseSettings({}, defaults)
    expect([parsed.automationDailyTaps, parsed.automationQuietHours, parsed.fileFolders]).toEqual([5, null, []])
    const bad = parseSettings({ automationDailyTaps: 99, automationQuietHours: { start: '25:00', end: '07:00' }, fileFolders: ['relative/path'] }, defaults)
    expect([bad.automationDailyTaps, bad.automationQuietHours, bad.fileFolders]).toEqual([5, null, []])
    const good = parseSettings({ automationDailyTaps: 3, automationQuietHours: { start: '22:00', end: '07:00' }, fileFolders: ['/Users/me/Desktop'] }, defaults)
    expect([good.automationDailyTaps, good.automationQuietHours, good.fileFolders]).toEqual([3, { start: '22:00', end: '07:00' }, ['/Users/me/Desktop']])
  })

  test.each([0, 21, 2.5, -1, Number.NaN])('a daily tap limit of %s is refused', (taps) => {
    expect(applySettingsPatch(defaults, { automationDailyTaps: taps }).ok).toBe(false)
  })

  test.each([1, 5, 20])('a daily tap limit of %s is accepted', (taps) => {
    const next = applySettingsPatch(defaults, { automationDailyTaps: taps })
    expect(next.ok && next.value.automationDailyTaps).toBe(taps)
  })

  test('quiet hours are null or two different HH:mm times; anything else is refused', () => {
    expect(applySettingsPatch(defaults, { automationQuietHours: null }).ok).toBe(true)
    const next = applySettingsPatch(defaults, { automationQuietHours: { start: '22:00', end: '07:00' } })
    expect(next.ok && next.value.automationQuietHours).toEqual({ start: '22:00', end: '07:00' })
    for (const bad of [{ start: '22:00', end: '22:00' }, { start: '24:00', end: '07:00' }, { start: '9', end: '10:00' }, { start: '22:00' }, 'night'] as unknown[]) {
      expect(applySettingsPatch(defaults, { automationQuietHours: bad as never }).ok).toBe(false)
    }
  })

  test('folders must be absolute and real-looking: trimmed, tidied, de-duplicated, at most 20', () => {
    const next = applySettingsPatch(defaults, { fileFolders: [' /Users/me/Desktop/ ', '/Users/me/Desktop', '/Users/me/Downloads'] })
    expect(next.ok && next.value.fileFolders).toEqual(['/Users/me/Desktop', '/Users/me/Downloads'])
    for (const bad of [['relative'], ['/'], ['/Users/me/../root'], ['/Users/me/\u0000x'], [''], [7 as unknown as string], Array.from({ length: 21 }, (_, i) => `/Users/me/f${i}`), ['/' + 'x'.repeat(600)]]) {
      expect(applySettingsPatch(defaults, { fileFolders: bad }).ok, JSON.stringify(bad).slice(0, 40)).toBe(false)
    }
  })

  test('a patch that does not mention them leaves them as they were', () => {
    const set = { ...defaults, automationDailyTaps: 8, automationQuietHours: { start: '22:00', end: '07:00' }, fileFolders: ['/Users/me/Desktop'] }
    const next = applySettingsPatch(set, { monthlyCapUsd: 20 })
    expect(next.ok && [next.value.automationDailyTaps, next.value.automationQuietHours, next.value.fileFolders]).toEqual([8, { start: '22:00', end: '07:00' }, ['/Users/me/Desktop']])
  })
})

describe('recap overnight start', () => {
  test('defaults to 19:00 and a bad stored value falls back', () => {
    expect(parseSettings({}, defaults).recapOvernightFrom).toBe('19:00')
    expect(parseSettings({ recapOvernightFrom: '25:99' }, defaults).recapOvernightFrom).toBe('19:00')
    expect(parseSettings({ recapOvernightFrom: '18:30' }, defaults).recapOvernightFrom).toBe('18:30')
  })

  test('a patch with a bad time is rejected and a good one is kept', () => {
    expect(applySettingsPatch(defaults, { recapOvernightFrom: '25:99' }).ok).toBe(false)
    const ok = applySettingsPatch(defaults, { recapOvernightFrom: '20:00' })
    expect(ok.ok && ok.value.recapOvernightFrom).toBe('20:00')
  })
})

describe('channel settings', () => {
  test('defaults: recaps pick the best door, alerts go to both, WhatsApp is off, safe, unpaired, three days', () => {
    expect(parseSettings({}, defaults)).toMatchObject({ recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3 })
  })

  test('a patch is checked: content, where, the owner number and the wait', () => {
    expect(applySettingsPatch(defaults, { whatsappContent: 'all' as never }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { recapWhere: 'everywhere' as never }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { alertWhere: 'auto' as never }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { whatsappOwner: '0611111111' }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { whatsappOwner: '+12' }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { waitOthersDays: 0 }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { waitOthersDays: 31 }).ok).toBe(false)
    expect(applySettingsPatch(defaults, { whatsappEnabled: 'yes' as never }).ok).toBe(false)
    const ok = applySettingsPatch(defaults, { whatsappContent: 'full', recapWhere: 'both', alertWhere: 'whatsapp', whatsappOwner: '+33611111111', waitOthersDays: 5, whatsappEnabled: true })
    expect(ok.ok && ok.value).toMatchObject({ whatsappContent: 'full', recapWhere: 'both', alertWhere: 'whatsapp', whatsappOwner: '+33611111111', waitOthersDays: 5, whatsappEnabled: true })
  })

  test('bad stored values fall back to the defaults', () => {
    expect(parseSettings({ whatsappContent: 'all', whatsappOwner: 'x', waitOthersDays: 99, recapWhere: 7 }, defaults)).toMatchObject({ whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, recapWhere: 'auto' })
  })
})
