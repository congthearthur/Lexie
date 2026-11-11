import type { Rule } from './rule'

/** A ready-made rule the owner can add in one click. The page shows its name and summary. */
export interface Template {
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly rule: Omit<Rule, 'id' | 'createdAt' | 'enabled' | 'origin'>
}

const tell = { type: 'tell', title: '{{title}}', detail: '{{detail}}' } as const

export const TEMPLATES: readonly Template[] = [
  {
    id: 'downloads-over-2gb',
    name: 'Downloads over 2 GB',
    summary: 'Tells you when your Downloads folder grows past 2 GB, so you can clear it.',
    rule: { name: 'Downloads over 2 GB', trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 2 } }, steps: [tell], perDay: 1 },
  },
  {
    id: 'screenshot-pile',
    name: 'Screenshot pile over 30',
    summary: 'When 30 or more screenshots pile up on your Desktop, offers to tidy them into a folder. You approve a list first.',
    rule: {
      name: 'Screenshot pile over 30',
      trigger: { connector: 'files', name: 'file_count_over', params: { folder: 'Desktop', count: 30, kind: 'screenshot' } },
      steps: [tell, { type: 'do', connector: 'files', tool: 'move', input: { root: '{{data.folder}}' } }],
      perDay: 1,
    },
  },
  {
    id: 'disk-almost-full',
    name: 'Disk almost full (90%)',
    summary: 'Tells you when your disk is 90% full.',
    rule: { name: 'Disk almost full (90%)', trigger: { connector: 'files', name: 'disk_nearly_full', params: { percent: 90 } }, steps: [tell], perDay: 1 },
  },
  {
    id: 'event-in-10',
    name: 'Event starts in 10 minutes',
    summary: 'A nudge ten minutes before each calendar event, so nothing sneaks up on you.',
    rule: { name: 'Event starts in 10 minutes', trigger: { connector: 'calendar', name: 'event_starts_soon', params: { minutes: 10 } }, steps: [tell], perDay: 10 },
  },
  {
    id: 'overdue-reminder',
    name: 'Overdue reminder',
    summary: 'Tells you when a reminder has gone past its date.',
    rule: { name: 'Overdue reminder', trigger: { connector: 'reminders', name: 'reminder_overdue', params: {} }, steps: [tell], perDay: 5 },
  },
  {
    id: 'email-from-person',
    name: 'Email from a person you name',
    summary: 'Taps you when an email arrives from someone. After adding it, edit the rule to put in their name or address.',
    rule: { name: 'Email from a person you name', trigger: { connector: 'mail', name: 'mail_from_sender', params: { sender: '' } }, steps: [tell], perDay: 5 },
  },
]

export function ruleFromTemplate(template: Template, id: string, now: number): Rule {
  return { ...template.rule, id, enabled: true, origin: 'template', createdAt: now }
}

/** The two things that already run on their own, shown read-only on the Watchers page. They are switched in Settings. */
export interface BuiltIn {
  readonly id: 'calendar-suggestions' | 'mail-sorting'
  readonly name: string
  readonly summary: string
  readonly on: boolean
}

export function builtIns(settings: { readonly calendarSuggestions: boolean; readonly mailSorting: boolean }): readonly BuiltIn[] {
  return [
    { id: 'calendar-suggestions', name: 'Reminder ideas from my calendar', summary: 'Suggests reminders for far-off events, with no model call.', on: settings.calendarSuggestions },
    { id: 'mail-sorting', name: 'Sort my email', summary: 'Sorts new mail into Priority, Important, Not urgent and Spam, and taps you for Priority.', on: settings.mailSorting },
  ]
}
