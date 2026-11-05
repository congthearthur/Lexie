// Plain words for a local `YYYY-MM-DDTHH:mm`, worked out on the page from the value itself, so the words
// always match what the date picker holds (an edit can never leave them stale).

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const VALUE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/

/** "Fri 13 Nov, 9:00"; a date alone is "Fri 20 Nov"; empty is "No date"; unreadable text comes back unchanged. */
export function describeLocalValue(value: string): string {
  if (value === '') return 'No date'
  const match = VALUE.exec(value)
  if (!match) return value
  const [, year, month, day, hour, minute] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  const named = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
  return hour === undefined ? named : `${named}, ${Number(hour)}:${minute}`
}

const two = (n: number): string => String(n).padStart(2, '0')

/** True when the value is before `now` (the page's own clock, i.e. the Mac's time zone). */
export function isPastLocalValue(value: string, now: Date): boolean {
  const match = VALUE.exec(value)
  if (!match) return false
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  if (match[4] === undefined) return value < today
  return value < `${today}T${two(now.getHours())}:${two(now.getMinutes())}`
}
