import type { Trigger } from '@ultron/core'
import { addMinutesLocal, describeFixed, localNow, minutesBetween } from '../dates'
import { oneLine } from '../text'
import type { CalendarClient } from './client'

const MIN_MINUTES = 1
const MAX_MINUTES = 120

/** What Lexie can notice about the calendar. */
export function createCalendarTriggers(client: CalendarClient): readonly Trigger[] {
  const startsSoon: Trigger = {
    name: 'event_starts_soon',
    description: 'A timed event starts within a number of minutes.',
    input: { type: 'object', properties: { minutes: { type: 'number', description: 'How many minutes ahead (1 to 120).' } }, required: ['minutes'] },
    async check(params, ctx) {
      const asked = typeof params.minutes === 'number' ? params.minutes : 10
      const minutes = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(asked)))
      const from = localNow(ctx.now, ctx.timeZone)
      const to = addMinutesLocal(from, minutes)
      if (to === undefined) return []
      const result = await client.events({ from, to })
      if (!result.ok) return []
      return result.events
        .filter((e) => !e.allDay && e.start >= from && e.start <= to)
        .map((e) => {
          const away = minutesBetween(from, e.start) ?? 0
          return {
            key: `event|${e.id}|${e.start}`,
            title: `${oneLine(e.title)} starts in ${away} min`,
            detail: `At ${describeFixed(e.start)}${e.location === '' ? '' : `, ${oneLine(e.location)}`}.`,
            data: { title: oneLine(e.title), start: e.start, minutes: String(away) },
          }
        })
    },
  }
  return [startsSoon]
}
