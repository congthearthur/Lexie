import { describe, expect, test } from 'vitest'
import { wakePatch } from '../src/store/wake'
import type { Settings } from '../src/store/settings'

const base: Settings = { hotkey: 'Alt+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'off', awarenessNoticeSeen: true, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [] }

describe('wakePatch', () => {
  test('someone who turned him off is woken by choosing on, and counts as having been told', () => {
    expect(wakePatch(base)).toEqual({ awarenessChoice: 'on', awarenessNoticeSeen: true })
  })

  test('is only for a sleeping Lexie: already on does nothing', () => {
    expect(wakePatch({ ...base, awarenessChoice: 'on' })).toBeUndefined()
    expect(wakePatch({ ...base, awarenessChoice: 'unset', awarenessNoticeSeen: true })).toBeUndefined() // on by default after the hello
  })

  test('never skips the first hello: a pending hello is not woken by a click on the bar', () => {
    expect(wakePatch({ ...base, awarenessChoice: 'unset', awarenessNoticeSeen: false })).toBeUndefined()
  })
})
