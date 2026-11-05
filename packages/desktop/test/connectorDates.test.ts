import { describe, expect, test } from 'vitest'
import { addMinutesLocal, describeFixed, describeRange, describeWhen, isPast, minutesBetween, toLocalDatetimeValue } from '../src/connectors/dates'

const PARIS = 'Europe/Paris'
const HCM = 'Asia/Ho_Chi_Minh'

describe('toLocalDatetimeValue', () => {
  test('converts an ISO time with an offset into the Mac zone', () => {
    expect(toLocalDatetimeValue('2026-11-13T08:00:00Z', PARIS)).toBe('2026-11-13T09:00')
    expect(toLocalDatetimeValue('2026-11-13T09:00:00+01:00', PARIS)).toBe('2026-11-13T09:00')
    expect(toLocalDatetimeValue('2026-11-13T09:00:00+07:00', PARIS)).toBe('2026-11-13T03:00')
  })

  test('reads a time without an offset as already local', () => {
    expect(toLocalDatetimeValue('2026-11-13T09:00', PARIS)).toBe('2026-11-13T09:00')
    expect(toLocalDatetimeValue('2026-11-13T09:00:30', PARIS)).toBe('2026-11-13T09:00')
  })

  test('uses the right offset on each side of a daylight-saving change', () => {
    expect(toLocalDatetimeValue('2026-03-29T00:30:00Z', PARIS)).toBe('2026-03-29T01:30')
    expect(toLocalDatetimeValue('2026-03-29T01:30:00Z', PARIS)).toBe('2026-03-29T03:30')
    expect(toLocalDatetimeValue('2026-10-25T00:30:00Z', PARIS)).toBe('2026-10-25T02:30')
    expect(toLocalDatetimeValue('2026-10-25T01:30:00Z', PARIS)).toBe('2026-10-25T02:30')
  })

  test.each(['', 'tomorrow', '2026-02-30T09:00', '2026-11-13', '2026-11-13T25:00', '13/11/2026 09:00', '2026-11-13T09:00+99:00'])(
    'refuses %j',
    (bad) => {
      expect(toLocalDatetimeValue(bad, PARIS)).toBeUndefined()
    },
  )
})

describe('describeWhen', () => {
  const now = new Date('2026-11-12T10:00:00Z') // Thu 12 Nov, 11:00 in Paris

  test('names the weekday, day and month', () => {
    expect(describeWhen('2026-11-13T09:00', now, PARIS)).toBe('Tomorrow, 9:00')
    expect(describeWhen('2026-11-14T14:30', now, PARIS)).toBe('Sat 14 Nov, 14:30')
  })

  test('says Today and Tomorrow', () => {
    expect(describeWhen('2026-11-12T18:05', now, PARIS)).toBe('Today, 18:05')
  })

  test('shows the right weekday across daylight-saving changes and in other zones', () => {
    expect(describeWhen('2026-03-30T09:00', new Date('2026-03-20T00:00:00Z'), PARIS)).toBe('Mon 30 Mar, 9:00')
    expect(describeWhen('2026-10-26T09:00', new Date('2026-10-01T00:00:00Z'), PARIS)).toBe('Mon 26 Oct, 9:00')
    expect(describeWhen('2026-11-13T09:00', new Date('2026-11-01T00:00:00Z'), HCM)).toBe('Fri 13 Nov, 9:00')
  })

  test('uses the zone to decide what today is', () => {
    const lateUtc = new Date('2026-11-12T23:30:00Z') // already Fri 13 Nov in Ho Chi Minh
    expect(describeWhen('2026-11-13T09:00', lateUtc, HCM)).toBe('Today, 9:00')
    expect(describeWhen('2026-11-13T09:00', lateUtc, 'America/New_York')).toBe('Tomorrow, 9:00')
  })

  test('shows a date without a time as just the day', () => {
    expect(describeWhen('2026-11-20', now, PARIS)).toBe('Fri 20 Nov')
  })

  test('hands back text it cannot read unchanged', () => {
    expect(describeWhen('soon', now, PARIS)).toBe('soon')
  })
})

describe('isPast', () => {
  const now = new Date('2026-11-12T10:00:00Z') // 11:00 in Paris

  test('flags earlier today and yesterday', () => {
    expect(isPast('2026-11-12T10:59', now, PARIS)).toBe(true)
    expect(isPast('2026-11-11T09:00', now, PARIS)).toBe(true)
  })

  test('does not flag now or later', () => {
    expect(isPast('2026-11-12T11:00', now, PARIS)).toBe(false)
    expect(isPast('2026-11-12T11:01', now, PARIS)).toBe(false)
    expect(isPast('2027-01-01T00:00', now, PARIS)).toBe(false)
  })

  test('a date without a time is past only on earlier days', () => {
    expect(isPast('2026-11-12', now, PARIS)).toBe(false)
    expect(isPast('2026-11-11', now, PARIS)).toBe(true)
  })

  test('unreadable text is not flagged', () => {
    expect(isPast('soon', now, PARIS)).toBe(false)
  })
})

describe('addMinutesLocal', () => {
  test('adds minutes on the wall clock', () => {
    expect(addMinutesLocal('2026-11-10T12:00', 60)).toBe('2026-11-10T13:00')
  })

  test('rolls over midnight, months and leap days', () => {
    expect(addMinutesLocal('2026-11-10T23:30', 60)).toBe('2026-11-11T00:30')
    expect(addMinutesLocal('2026-12-31T23:30', 60)).toBe('2027-01-01T00:30')
    expect(addMinutesLocal('2028-02-28T23:30', 60)).toBe('2028-02-29T00:30')
  })

  test('goes backwards with negative minutes', () => {
    expect(addMinutesLocal('2026-11-11T00:15', -30)).toBe('2026-11-10T23:45')
  })

  test.each(['', 'soon', '2026-02-30T09:00', '2026-11-10'])('refuses %j', (bad) => {
    expect(addMinutesLocal(bad, 60)).toBeUndefined()
  })
})

describe('minutesBetween', () => {
  test('is end minus start on the wall clock', () => {
    expect(minutesBetween('2026-11-10T12:00', '2026-11-10T13:00')).toBe(60)
    expect(minutesBetween('2026-11-10T23:00', '2026-11-11T01:30')).toBe(150)
  })

  test('is negative when the end is earlier', () => {
    expect(minutesBetween('2026-11-10T13:00', '2026-11-10T12:00')).toBe(-60)
  })

  test('is undefined for text it cannot read', () => {
    expect(minutesBetween('x', '2026-11-10T12:00')).toBeUndefined()
    expect(minutesBetween('2026-11-10T12:00', '')).toBeUndefined()
  })
})

describe('describeFixed', () => {
  test('names the weekday and never says Today or Tomorrow', () => {
    expect(describeFixed('2026-11-10T12:00')).toBe('Tue 10 Nov, 12:00')
    expect(describeFixed('2026-11-10T09:05')).toBe('Tue 10 Nov, 9:05')
  })

  test('a date alone is just the day; unreadable text comes back unchanged', () => {
    expect(describeFixed('2026-11-10')).toBe('Tue 10 Nov')
    expect(describeFixed('soon')).toBe('soon')
  })
})

describe('describeRange', () => {
  test('one day shows the times once', () => {
    expect(describeRange('2026-11-10T12:00', '2026-11-10T13:00')).toBe('Tue 10 Nov, 12:00 – 13:00')
  })

  test('across days names both', () => {
    expect(describeRange('2026-11-10T12:00', '2026-11-11T09:00')).toBe('Tue 10 Nov, 12:00 – Wed 11 Nov, 9:00')
  })

  test('all-day events say so', () => {
    expect(describeRange('2026-11-10', '2026-11-10')).toBe('Tue 10 Nov, all day')
    expect(describeRange('2026-11-10', '2026-11-12')).toBe('Tue 10 Nov – Thu 12 Nov, all day')
  })

  test('is the same text for the same event whenever it is asked (stable between a card and its commit)', () => {
    expect(describeRange('2026-11-10T12:00', '2026-11-10T13:00')).toBe(describeRange('2026-11-10T12:00', '2026-11-10T13:00'))
  })
})
