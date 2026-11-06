import { describe, expect, test } from 'vitest'
import { createMailLedger, MAIL_LEDGER_TTL_MS, MAIL_NOT_NOW_MS } from '../src/mailSort/ledger'

const DAY = 86_400_000
const NOW = new Date(2026, 10, 5, 12, 0).getTime()
const hash = (text: string): string => `h(${text.length}:${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)})`

function setup(initial?: string) {
  let saved = initial
  let clock = NOW
  const make = () => createMailLedger({ load: () => saved, save: (t) => { saved = t }, now: () => clock, hash })
  return { ledger: make(), reload: make, text: () => saved, advance: (ms: number) => { clock += ms } }
}

describe('createMailLedger', () => {
  test('a recorded message is remembered with its level, also after a restart', () => {
    const { ledger, reload } = setup()
    expect(ledger.has('a|1')).toBe(false)
    ledger.record('a|1', 'priority', true)
    expect(ledger.has('a|1')).toBe(true)
    expect(reload().levelOf('a|1')).toBe('priority')
    expect(ledger.has('a|2')).toBe(false)
  })

  test('the file holds hashes, levels and times only: no id, sender, subject or reason', () => {
    const { ledger, text } = setup()
    ledger.record('SECRET-ACCOUNT|424242', 'important', false)
    const raw = text()!
    expect(raw).not.toContain('SECRET')
    expect(raw).not.toContain('424242')
    expect(Object.keys(JSON.parse(raw)[0]).sort()).toEqual(['at', 'expiresAt', 'key', 'level', 'tapped'])
  })

  test('entries expire after 45 days', () => {
    const { ledger, advance } = setup()
    ledger.record('a|1', 'priority', true)
    advance(MAIL_LEDGER_TTL_MS - 1000)
    expect(ledger.has('a|1')).toBe(true)
    advance(2000)
    expect(ledger.has('a|1')).toBe(false)
  })

  test('Not now mutes a message for 24 hours and then lets go', () => {
    const { ledger, advance } = setup()
    ledger.record('a|1', 'priority', true)
    expect(ledger.muted('a|1')).toBe(false)
    ledger.notNow('a|1')
    expect(ledger.muted('a|1')).toBe(true)
    advance(MAIL_NOT_NOW_MS + 1000)
    expect(ledger.muted('a|1')).toBe(false)
  })

  test('tappedToday counts only tapped messages of the local day and resets next day', () => {
    const { ledger, advance } = setup()
    ledger.record('a|1', 'priority', true)
    ledger.record('a|2', 'priority', true)
    ledger.record('a|3', 'priority', false)
    ledger.record('a|4', 'important', false)
    expect(ledger.tappedToday()).toBe(2)
    advance(DAY)
    expect(ledger.tappedToday()).toBe(0)
  })

  test('a message sorted just before midnight and tapped just after counts toward the day it was tapped', () => {
    const { ledger, advance } = setup()
    ledger.record('a|1', 'priority', false)
    advance(DAY - 11 * 60 * 60 * 1000) // to 01:00 next day
    ledger.record('a|1', 'priority', true)
    expect(ledger.tappedToday()).toBe(1)
  })

  test('while held, records are written once at the release', () => {
    let saves = 0
    let saved: string | undefined
    const ledger = createMailLedger({ load: () => undefined, save: (t) => { saves += 1; saved = t }, now: () => NOW, hash })
    ledger.hold()
    ledger.record('a|1', 'priority', false)
    ledger.record('a|2', 'important', false)
    expect(saves).toBe(0)
    expect(ledger.has('a|2')).toBe(true)
    ledger.release()
    expect(saves).toBe(1)
    expect(JSON.parse(saved!)).toHaveLength(2)
  })

  test('an unreadable or foreign file is treated as empty', () => {
    expect(setup('not json').ledger.has('a|1')).toBe(false)
    expect(setup('{"a":1}').ledger.has('a|1')).toBe(false)
    expect(setup(JSON.stringify([{ key: 1 }])).ledger.has('a|1')).toBe(false)
  })

  test('a failing save never throws and never logs the id', () => {
    let clock = NOW
    const ledger = createMailLedger({ load: () => undefined, save: () => { throw new Error('disk SECRET|1') }, now: () => clock, hash })
    expect(() => ledger.record('a|1', 'priority', true)).not.toThrow()
    expect(ledger.has('a|1')).toBe(true)
    clock += 1
  })

  test('a tapped message stays open until it is answered, also after a restart; Not now answers it', () => {
    const { ledger, reload } = setup()
    ledger.record('a|1', 'priority', true)
    ledger.record('a|2', 'priority', true)
    expect(reload().unanswered('a|1')).toBe(true)
    ledger.answered('a|1')
    ledger.notNow('a|2')
    const again = reload()
    expect(again.unanswered('a|1')).toBe(false)
    expect(again.unanswered('a|2')).toBe(false)
    expect(again.tappedToday()).toBe(2)
  })

  test('sorting a message again without a tap closes its open offer', () => {
    const { ledger } = setup()
    ledger.record('a|1', 'priority', true)
    ledger.record('a|1', 'important', false)
    expect(ledger.unanswered('a|1')).toBe(false)
  })
})
