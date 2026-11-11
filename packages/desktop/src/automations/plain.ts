import type { Rule } from './rule'

const MAX_VALUE = 80
const NOUN: Readonly<Record<string, string>> = { screenshot: 'screenshots', installer: 'installers', document: 'documents', image: 'images', archive: 'archives', other: 'other files' }

/** A value from a rule, on one line and short, for use in a sentence. */
const clean = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE)

function when(rule: Rule): string {
  const params = rule.trigger.params
  const key = `${rule.trigger.connector}.${rule.trigger.name}`
  switch (key) {
    case 'files.file_count_over': {
      const kind = typeof params.kind === 'string' && params.kind !== 'any' ? (NOUN[params.kind] ?? 'files') : 'files'
      return `${clean(params.folder)} has more than ${clean(params.count)} ${kind}`
    }
    case 'files.folder_size_over': return `${clean(params.folder)} grows past ${clean(params.gigabytes)} GB`
    case 'files.disk_nearly_full': return `your disk is ${clean(params.percent)}% full`
    case 'reminders.reminder_overdue': return 'a reminder is overdue'
    case 'calendar.event_starts_soon': return `an event starts in ${clean(params.minutes)} minutes`
    case 'mail.mail_from_sender': return `an email arrives from ${clean(params.sender)}`
    default: return `something I'm watching for (${clean(rule.trigger.name).replace(/_/g, ' ')}) happens`
  }
}

function action(rule: Rule): string {
  const step = rule.steps.find((item) => item.type === 'do')
  if (step?.type !== 'do') return "I'll tell you"
  if (step.connector === 'files' && step.tool === 'move') return "I'll tell you and offer to tidy them into a Screenshots folder"
  if (step.connector === 'files' && step.tool === 'trash') return "I'll tell you and offer to move files to the Trash"
  return `I'll tell you and offer to do it (${clean(step.tool).replace(/_/g, ' ')}), after you approve`
}

function limit(perDay: number): string {
  return perDay === 1 ? 'At most once a day.' : `At most ${perDay} times a day.`
}

/** A rule in one or two plain sentences for the owner: what Lexie watches, what she does, and how often. */
export function plainRule(rule: Rule): string {
  return `When ${when(rule)}, ${action(rule)}. ${limit(rule.perDay)}`
}
