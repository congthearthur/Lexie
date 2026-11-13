import { describe, expect, test, vi } from 'vitest'
import { saveAndApply } from '../src/store/safeSave'
import type { Settings } from '../src/store/settings'

const current: Settings = { hotkey: 'Alt+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [] }

describe('saveAndApply', () => {
  test('a saved change is applied as saved, and reported as saved', () => {
    const apply = vi.fn()
    const saved = { ...current, awarenessChoice: 'off' as const, awarenessNoticeSeen: true }
    const ok = saveAndApply({ current: () => current, update: () => ({ ok: true, value: saved }), apply, logError: vi.fn() }, { awarenessChoice: 'off', awarenessNoticeSeen: true })
    expect(ok).toBe(true)
    expect(apply).toHaveBeenCalledWith(saved)
  })

  test('a file that cannot be written still applies the change for this session, and says it was not saved', () => {
    const apply = vi.fn()
    const logError = vi.fn()
    const ok = saveAndApply(
      { current: () => current, update: () => { throw Object.assign(new Error('EACCES /Users/someone/settings.json'), { name: 'Error' }) }, apply, logError },
      { awarenessChoice: 'off', awarenessNoticeSeen: true },
    )
    expect(ok).toBe(false)
    expect(apply).toHaveBeenCalledWith({ ...current, awarenessChoice: 'off', awarenessNoticeSeen: true })
    expect(JSON.stringify(logError.mock.calls)).not.toContain('someone')
  })

  test('a refused change is not applied at all', () => {
    const apply = vi.fn()
    const ok = saveAndApply({ current: () => current, update: () => ({ ok: false, reason: 'no' }), apply, logError: vi.fn() }, { awarenessChoice: 'off' })
    expect(ok).toBe(false)
    expect(apply).not.toHaveBeenCalled()
  })

  test('nothing is thrown whatever goes wrong', () => {
    expect(() => saveAndApply({ current: () => current, update: () => { throw new Error('boom') }, apply: () => { throw new Error('apply failed') }, logError: vi.fn() }, { awarenessNoticeSeen: true })).not.toThrow()
  })
})
