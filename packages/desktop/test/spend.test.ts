import { describe, expect, test } from 'vitest'
import {
  addSpend,
  isOverMonthlyCap,
  monthKey,
  parseLedger,
  spentInMonth,
} from '../src/store/spend'

describe('monthKey', () => {
  test('formats a date as YYYY-MM in UTC', () => {
    expect(monthKey(new Date('2026-11-03T14:00:00Z'))).toBe('2026-11')
    expect(monthKey(new Date('2026-01-31T23:59:59Z'))).toBe('2026-01')
  })
})

describe('spend ledger', () => {
  test('reads zero for a month with no spend', () => {
    expect(spentInMonth({}, '2026-11')).toBe(0)
  })

  test('adds spend without mutating the previous ledger', () => {
    const before = { '2026-11': 1 }
    const after = addSpend(before, '2026-11', 0.5)
    expect(after).toEqual({ '2026-11': 1.5 })
    expect(before).toEqual({ '2026-11': 1 })
  })

  test('keeps months separate', () => {
    const ledger = addSpend(addSpend({}, '2026-10', 3), '2026-11', 2)
    expect(spentInMonth(ledger, '2026-10')).toBe(3)
    expect(spentInMonth(ledger, '2026-11')).toBe(2)
  })

  test('ignores negative or non-finite amounts', () => {
    expect(addSpend({}, '2026-11', -1)).toEqual({})
    expect(addSpend({}, '2026-11', Number.NaN)).toEqual({})
  })

  test('reports when the cap is reached', () => {
    const ledger = { '2026-11': 10 }
    expect(isOverMonthlyCap(ledger, '2026-11', 10)).toBe(true)
    expect(isOverMonthlyCap(ledger, '2026-11', 10.01)).toBe(false)
  })

  test('a cap of zero blocks everything', () => {
    expect(isOverMonthlyCap({}, '2026-11', 0)).toBe(true)
  })
})

describe('parseLedger', () => {
  test('keeps valid month entries and drops junk', () => {
    expect(parseLedger({ '2026-11': 2, bad: 5, '2026-10': -1, '2026-09': 'x' })).toEqual({
      '2026-11': 2,
    })
  })

  test('returns an empty ledger for non-objects', () => {
    expect(parseLedger(null)).toEqual({})
  })
})
