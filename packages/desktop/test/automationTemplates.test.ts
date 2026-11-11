import { createRegistry } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { builtIns, ruleFromTemplate, TEMPLATES } from '../src/automations/templates'
import { validateRule } from '../src/automations/rule'
import { createCalendarConnector } from '../src/connectors/calendar/connector'
import { createFilesConnector } from '../src/connectors/files/connector'
import { createMailConnector } from '../src/connectors/mail/connector'
import { createRemindersConnector } from '../src/connectors/reminders/connector'

const registry = createRegistry([
  createRemindersConnector({} as never),
  createCalendarConnector({} as never),
  createMailConnector({} as never, { draftReply: async () => '' }),
  createFilesConnector({ roots: () => [] } as never, {} as never, { now: () => 0 }),
])

describe('templates', () => {
  test('there are five, each with a unique id and name and a plain summary', () => {
    expect(TEMPLATES).toHaveLength(5)
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(5)
    expect(new Set(TEMPLATES.map((t) => t.name)).size).toBe(5)
    for (const template of TEMPLATES) expect(template.summary.length).toBeGreaterThan(10)
  })

  test.each(TEMPLATES.map((t) => [t.id, t] as const))('%s becomes a valid, enabled rule from a template against the real connectors', (_id, template) => {
    const rule = ruleFromTemplate(template, 'r1', 123)
    expect(rule).toMatchObject({ id: 'r1', enabled: true, origin: 'template', createdAt: 123, name: template.name })
    const checked = validateRule(rule, registry)
    expect(checked.ok, checked.ok ? '' : checked.reason).toBe(true)
  })

  test('the screenshot template suggests a tidy through the gated move tool, never trashing', () => {
    const rule = ruleFromTemplate(TEMPLATES.find((t) => t.id === 'screenshot-pile')!, 'r', 1)
    const action = rule.steps.find((s) => s.type === 'do')
    expect(action).toMatchObject({ connector: 'files', tool: 'move' })
  })

  test('no template can delete: none uses a trash step', () => {
    for (const template of TEMPLATES) expect(JSON.stringify(template.rule.steps)).not.toContain('trash')
  })
})

describe('built-in entries', () => {
  test('mirror the two switches that already exist, read only', () => {
    expect(builtIns({ calendarSuggestions: true, mailSorting: false })).toEqual([
      expect.objectContaining({ id: 'calendar-suggestions', on: true }),
      expect.objectContaining({ id: 'mail-sorting', on: false }),
    ])
    expect(builtIns({ calendarSuggestions: false, mailSorting: true }).map((b) => b.on)).toEqual([false, true])
  })
})
