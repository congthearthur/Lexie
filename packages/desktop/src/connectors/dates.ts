import { isValidDatetimeValue } from '@ultron/core'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const MAX_OFFSET_HOURS = 14
const DAY_MS = 86_400_000

const ISO_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/
const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/

/** The wall-clock time in `timeZone` as `YYYY-MM-DDTHH:mm`. */
function zonedValue(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

/** The wall-clock time in `timeZone` as local `YYYY-MM-DDTHH:mm`, the form the helpers take. */
export const localNow = (now: Date, timeZone: string): string => zonedValue(now, timeZone)

function hasSaneOffset(offset: string): boolean {
  if (offset === 'Z') return true
  const [hours, minutes] = offset.slice(1).split(':').map(Number) as [number, number]
  return hours <= MAX_OFFSET_HOURS && minutes <= 59
}

/**
 * Turns the model's ISO 8601 time into the Mac's local `YYYY-MM-DDTHH:mm`.
 * A time with no offset is read as already local. Anything unreadable gives undefined.
 */
export function toLocalDatetimeValue(iso: string, timeZone: string): string | undefined {
  const match = ISO_PATTERN.exec(iso)
  if (!match) return undefined
  const [, day, time, offset] = match as unknown as [string, string, string, string | undefined]
  const local = `${day}T${time}`
  if (!isValidDatetimeValue(local)) return undefined
  if (offset === undefined) return local
  if (!hasSaneOffset(offset)) return undefined
  const instant = new Date(iso)
  return Number.isNaN(instant.getTime()) ? undefined : zonedValue(instant, timeZone)
}

interface LocalParts {
  readonly date: string
  readonly time: string | undefined
}

function splitLocal(value: string): LocalParts | undefined {
  const match = LOCAL_PATTERN.exec(value)
  if (!match) return undefined
  const [, year, month, day, hour, minute] = match
  return { date: `${year}-${month}-${day}`, time: hour === undefined ? undefined : `${hour}:${minute}` }
}

const utcDay = (date: string): Date => new Date(`${date}T00:00:00Z`)

/** "Today, 9:00", "Tomorrow, 9:00" or "Fri 13 Nov, 9:00"; a date alone is "Fri 20 Nov". */
export function describeWhen(value: string, now: Date, timeZone: string): string {
  const parts = splitLocal(value)
  if (!parts) return value
  const today = zonedValue(now, timeZone).slice(0, 10)
  const tomorrow = new Date(utcDay(today).getTime() + DAY_MS).toISOString().slice(0, 10)
  const day = utcDay(parts.date)
  const named = `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`
  const label = parts.date === today ? 'Today' : parts.date === tomorrow ? 'Tomorrow' : named
  if (parts.time === undefined) return label
  const [hour, minute] = parts.time.split(':')
  return `${label}, ${Number(hour)}:${minute}`
}

/** True when the value is before now in `timeZone`. A date alone is past only on earlier days. */
export function isPast(value: string, now: Date, timeZone: string): boolean {
  const parts = splitLocal(value)
  if (!parts) return false
  const current = zonedValue(now, timeZone)
  return parts.time === undefined ? parts.date < current.slice(0, 10) : value < current
}

/** Milliseconds of a local `YYYY-MM-DDTHH:mm` read as plain wall-clock time (no zone, so no daylight-saving jumps). */
function wallClockMs(value: string): number | undefined {
  if (!isValidDatetimeValue(value)) return undefined
  return Date.parse(`${value}:00Z`)
}

/** `value` moved by `minutes` on the wall clock; undefined if it is not a real `YYYY-MM-DDTHH:mm`. */
export function addMinutesLocal(value: string, minutes: number): string | undefined {
  const base = wallClockMs(value)
  return base === undefined ? undefined : new Date(base + minutes * 60_000).toISOString().slice(0, 16)
}

/** End minus start on the wall clock, in minutes (negative when the end is earlier). */
export function minutesBetween(start: string, end: string): number | undefined {
  const from = wallClockMs(start)
  const to = wallClockMs(end)
  return from === undefined || to === undefined ? undefined : Math.round((to - from) / 60_000)
}

function fixedParts(value: string): { readonly day: string; readonly time: string | undefined } | undefined {
  const parts = splitLocal(value)
  if (!parts) return undefined
  const day = utcDay(parts.date)
  const named = `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`
  if (parts.time === undefined) return { day: named, time: undefined }
  const [hour, minute] = parts.time.split(':')
  return { day: named, time: `${Number(hour)}:${minute}` }
}

/** "Tue 10 Nov, 12:00". Never says Today or Tomorrow, so it reads the same whenever it is asked. */
export function describeFixed(value: string): string {
  const parts = fixedParts(value)
  if (!parts) return value
  return parts.time === undefined ? parts.day : `${parts.day}, ${parts.time}`
}

/** "Tue 10 Nov, 12:00 – 13:00", across days both are named, and all-day events (dates only) say so. */
export function describeRange(start: string, end: string): string {
  const from = fixedParts(start)
  const to = fixedParts(end)
  if (!from || !to) return `${start} – ${end}`
  if (from.time === undefined || to.time === undefined) {
    return from.day === to.day ? `${from.day}, all day` : `${from.day} – ${to.day}, all day`
  }
  if (from.day === to.day) return `${from.day}, ${from.time} – ${to.time}`
  return `${from.day}, ${from.time} – ${to.day}, ${to.time}`
}
