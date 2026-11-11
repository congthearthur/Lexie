import type { Trigger } from '@ultron/core'
import { describeFixed, localNow } from '../dates'
import { oneLine } from '../text'
import type { RemindersClient } from './client'

const MAX_HITS = 10

/** What Lexie can notice about reminders. */
export function createReminderTriggers(client: RemindersClient): readonly Trigger[] {
  const overdue: Trigger = {
    name: 'reminder_overdue',
    description: 'An open reminder is past its date.',
    input: { type: 'object', properties: {} },
    async check(_params, ctx) {
      const now = localNow(ctx.now, ctx.timeZone)
      const result = await client.list({ to: now })
      if (!result.ok) return []
      return result.reminders
        .filter((r) => !r.completed && r.due !== null && r.due < now)
        .slice(0, MAX_HITS)
        .map((r) => ({
          key: `reminder|${r.id}|${r.due}`,
          title: `Overdue: ${oneLine(r.title)}`,
          detail: `Was due ${describeFixed(r.due!)}.`,
          data: { title: oneLine(r.title), due: describeFixed(r.due!), list: oneLine(r.list) },
        }))
    },
  }
  return [overdue]
}
