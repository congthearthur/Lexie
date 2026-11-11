import { describe, expect, test } from 'vitest'
import { parseTell, parseEnabled, parseFolderPath, parseId, parseRulePayload, parseSettingsPatch, parseStatus } from '../src/automations/ipcInput'

describe('parseId', () => {
  test('a short non-empty string passes; anything else does not', () => {
    expect(parseId('abc')).toEqual({ ok: true, value: 'abc' })
    expect(parseId('x'.repeat(64)).ok).toBe(true)
    for (const bad of ['', 'x'.repeat(65), 7, null, undefined, {}, []]) expect(parseId(bad).ok).toBe(false)
  })
})

describe('parseEnabled', () => {
  test('an id and a boolean, nothing else', () => {
    expect(parseEnabled({ id: 'r1', enabled: false })).toEqual({ ok: true, value: { id: 'r1', enabled: false } })
    for (const bad of [{ id: 'r1' }, { id: 'r1', enabled: 'yes' }, { id: 'r1', enabled: true, extra: 1 }, null, 'r1']) expect(parseEnabled(bad).ok).toBe(false)
  })
})

describe('parseStatus', () => {
  test('an id and one of the four statuses, nothing else', () => {
    expect(parseStatus({ id: 'n1', status: 'dismissed' })).toEqual({ ok: true, value: { id: 'n1', status: 'dismissed' } })
    for (const bad of [{ id: 'n1', status: 'weird' }, { id: 'n1' }, { id: 'n1', status: 'done', extra: 1 }, 5]) expect(parseStatus(bad).ok).toBe(false)
  })
})

describe('parseSettingsPatch', () => {
  test('taps and quiet hours only; unknown keys are refused', () => {
    expect(parseSettingsPatch({ dailyTaps: 4 })).toEqual({ ok: true, value: { dailyTaps: 4 } })
    expect(parseSettingsPatch({ quietHours: null })).toEqual({ ok: true, value: { quietHours: null } })
    expect(parseSettingsPatch({ quietHours: { start: '22:00', end: '07:00' } })).toEqual({ ok: true, value: { quietHours: { start: '22:00', end: '07:00' } } })
    for (const bad of [{ hotkey: 'x' }, { dailyTaps: 'many' }, { quietHours: 'night' }, { quietHours: { start: 1, end: 2 } }, [], null]) expect(parseSettingsPatch(bad).ok).toBe(false)
  })
})

describe('parseFolderPath', () => {
  test('a string path of sensible length', () => {
    expect(parseFolderPath('/Users/me/Desktop')).toEqual({ ok: true, value: '/Users/me/Desktop' })
    for (const bad of ['', 'x'.repeat(501), 5, null]) expect(parseFolderPath(bad).ok).toBe(false)
  })
})

describe('parseRulePayload', () => {
  test('an object of reasonable size is passed on for the service to validate; anything else is refused', () => {
    expect(parseRulePayload({ name: 'x' }).ok).toBe(true)
    for (const bad of ['text', 5, null, [], { name: 'x'.repeat(30_000) }]) expect(parseRulePayload(bad).ok).toBe(false)
  })
})

describe('parseTell', () => {
  test('one to 400 characters of text, trimmed; anything else is refused', () => {
    expect(parseTell('  keep my Desktop tidy ')).toEqual({ ok: true, value: 'keep my Desktop tidy' })
    for (const bad of ['', '   ', 'x'.repeat(401), 5, null, {}]) expect(parseTell(bad).ok).toBe(false)
    expect(parseTell('x'.repeat(400)).ok).toBe(true)
  })
})
