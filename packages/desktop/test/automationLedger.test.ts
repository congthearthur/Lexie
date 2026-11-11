import { describe, expect, test } from 'vitest'
import { AUTOMATION_LEDGER_TTL_MS, AUTOMATION_NOT_NOW_MS, createAutomationLedger } from '../src/automations/ledger'

const DAY = 86_400_000
const NOW = new Date(2026, 10, 11, 12, 0).getTime()
const hash = (text: string): string => `h${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)}`

function setup(initial?: string) {
  let saved = initial
  let clock = NOW
  const make = () => createAutomationLedger({ load: () => saved, save: (t) => { saved = t }, now: () => clock, hash })
  return { ledger: make(), reload: make, text: () => saved, advance: (ms: number) => { clock += ms }, setClock: (ms: number) => { clock = ms } }
}

describe('the automation ledger', () => {
  test('an item is handled once recorded, also after a restart', () => {
    const { ledger, reload } = setup()
    expect(ledger.handled('r1', 'k1')).toBe(false)
    ledger.record('r1', 'k1', true)
    expect(ledger.handled('r1', 'k1')).toBe(true)
    expect(reload().handled('r1', 'k1')).toBe(true)
    expect(ledger.handled('r1', 'k2')).toBe(false)
  })

  test('two rules on the same item are tracked separately', () => {
    const { ledger } = setup()
    ledger.record('r1', 'k1', true)
    expect(ledger.handled('r2', 'k1')).toBe(false)
    ledger.record('r2', 'k1', false)
    expect(ledger.handled('r2', 'k1')).toBe(true)
  })

  test('Not now mutes an item for 24 hours and then lets go', () => {
    const { ledger, advance } = setup()
    ledger.record('r1', 'k1', true)
    expect(ledger.muted('r1', 'k1')).toBe(false)
    ledger.notNow('r1', 'k1')
    expect(ledger.muted('r1', 'k1')).toBe(true)
    expect(ledger.muted('r2', 'k1')).toBe(false)
    advance(AUTOMATION_NOT_NOW_MS + 1000)
    expect(ledger.muted('r1', 'k1')).toBe(false)
  })

  test('taps and runs are counted for the local day only, and the taps count across rules', () => {
    const { ledger, advance } = setup()
    ledger.record('r1', 'k1', true)
    ledger.record('r1', 'k2', false)
    ledger.record('r2', 'k1', true)
    expect(ledger.tappedToday()).toBe(2)
    expect(ledger.ranToday('r1')).toBe(2)
    expect(ledger.ranToday('r2')).toBe(1)
    advance(DAY)
    expect(ledger.tappedToday()).toBe(0)
    expect(ledger.ranToday('r1')).toBe(0)
  })

  test('entries are forgotten after 45 days', () => {
    const { ledger, advance } = setup()
    ledger.record('r1', 'k1', true)
    advance(AUTOMATION_LEDGER_TTL_MS - 1000)
    expect(ledger.handled('r1', 'k1')).toBe(true)
    advance(2000)
    expect(ledger.handled('r1', 'k1')).toBe(false)
  })

  test('the clock moving backwards does not make a handled item new again', () => {
    const { ledger, setClock } = setup()
    ledger.record('r1', 'k1', true)
    setClock(NOW - 3 * DAY)
    expect(ledger.handled('r1', 'k1')).toBe(true)
  })

  test('the file holds hashes, flags and times only: no rule id, no item key', () => {
    const { ledger, text } = setup()
    ledger.record('RULE-SECRET-1', 'C:/Users/me/PRIVATE-FOLDER', true)
    const raw = text()!
    expect(raw).not.toContain('SECRET')
    expect(raw).not.toContain('PRIVATE')
    expect(Object.keys(JSON.parse(raw)[0]).sort()).toEqual(['at', 'expiresAt', 'key', 'ruleKey', 'tapped'])
  })

  test('while held, records are written once at the release', () => {
    let saves = 0
    const ledger = createAutomationLedger({ load: () => undefined, save: () => { saves += 1 }, now: () => NOW, hash })
    ledger.hold()
    ledger.record('r1', 'k1', false)
    ledger.record('r1', 'k2', false)
    expect(saves).toBe(0)
    expect(ledger.handled('r1', 'k2')).toBe(true)
    ledger.release()
    expect(saves).toBe(1)
  })

  test('an unreadable or foreign file is treated as empty, and a failing save never throws', () => {
    expect(setup('not json').ledger.handled('r1', 'k1')).toBe(false)
    expect(setup(JSON.stringify([{ key: 1 }])).ledger.handled('r1', 'k1')).toBe(false)
    const ledger = createAutomationLedger({ load: () => undefined, save: () => { throw new Error('disk SECRET') }, now: () => NOW, hash })
    expect(() => ledger.record('r1', 'k1', true)).not.toThrow()
    expect(ledger.handled('r1', 'k1')).toBe(true)
  })
})
