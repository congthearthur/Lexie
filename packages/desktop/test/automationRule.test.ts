import { createRegistry, type Connector, type GatedTool, type ImmediateTool, type Trigger } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { fill, validateRule, type Rule } from '../src/automations/rule'

const schema = (properties: Record<string, { type: 'string' | 'number' | 'boolean' }>, required: string[] = []) => ({ type: 'object' as const, properties, required })
const list: ImmediateTool = { name: 'list', description: 'List', dataClass: 'work', kind: 'read', input: schema({}), run: async () => ({ ok: true, text: '' }) }
const trash: GatedTool = {
  name: 'trash', description: 'Trash', dataClass: 'work', kind: 'delete', input: schema({ root: { type: 'string' } }, ['root']),
  propose: () => ({ question: 'q', primaryLabel: 'p', doneMessage: 'd', external: false, fields: [] }), commit: async () => ({ ok: true, text: '' }),
}
const big: Trigger = { name: 'folder_size_over', description: 'A folder is big', input: schema({ folder: { type: 'string' }, gigabytes: { type: 'number' } }, ['folder', 'gigabytes']), check: async () => [] }
const files: Connector = { id: 'files', name: 'Files', tools: [list, trash], triggers: [big] }
const registry = createRegistry([files])

const rule = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'r1', name: 'Big Downloads', enabled: true, origin: 'user', perDay: 3, createdAt: 1,
  trigger: { connector: 'files', name: 'folder_size_over', params: { folder: '/Users/me/Downloads', gigabytes: 2 } },
  steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }],
  ...patch,
})

describe('validateRule', () => {
  test('a valid rule passes and comes back typed', () => {
    const checked = validateRule(rule(), registry)
    expect(checked.ok).toBe(true)
    expect((checked as { rule: Rule }).rule.trigger.params).toEqual({ folder: '/Users/me/Downloads', gigabytes: 2 })
  })

  test('a tell step followed by a do step passes; the do step names a real tool', () => {
    const steps = [{ type: 'tell', title: 'Big', detail: 'x' }, { type: 'do', connector: 'files', tool: 'trash', input: { root: '{{data.folder}}' } }]
    expect(validateRule(rule({ steps }), registry).ok).toBe(true)
  })

  test.each([
    ['an unknown connector', { trigger: { connector: 'nope', name: 'folder_size_over', params: {} } }],
    ['an unknown trigger', { trigger: { connector: 'files', name: 'nope', params: {} } }],
    ['trigger params that break the trigger schema', { trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 5, gigabytes: 2 } } }],
    ['a missing trigger param', { trigger: { connector: 'files', name: 'folder_size_over', params: { folder: '/x' } } }],
    ['no steps', { steps: [] }],
    ['six steps', { steps: Array.from({ length: 6 }, () => ({ type: 'tell', title: 'a', detail: 'b' })) }],
    ['an unknown tool in a do step', { steps: [{ type: 'do', connector: 'files', tool: 'nope', input: {} }] }],
    ['two do steps', { steps: [{ type: 'do', connector: 'files', tool: 'trash', input: { root: 'a' } }, { type: 'do', connector: 'files', tool: 'trash', input: { root: 'b' } }] }],
    ['a do step before a tell step', { steps: [{ type: 'do', connector: 'files', tool: 'trash', input: { root: 'a' } }, { type: 'tell', title: 'a', detail: 'b' }] }],
    ['a non-string do input', { steps: [{ type: 'do', connector: 'files', tool: 'trash', input: { root: 5 } }] }],
    ['a name over 80 characters', { name: 'x'.repeat(81) }],
    ['an empty name', { name: '   ' }],
    ['perDay 0', { perDay: 0 }],
    ['perDay 21', { perDay: 21 }],
    ['an unknown origin', { origin: 'robot' }],
    ['an extra field', { sneaky: true }],
  ])('rejects %s with a short reason', (_label, patch) => {
    const checked = validateRule(rule(patch), registry)
    expect(checked.ok).toBe(false)
    expect((checked as { reason: string }).reason.length).toBeGreaterThan(3)
    expect((checked as { reason: string }).reason.length).toBeLessThan(160)
  })

  test.each([null, 'text', 5, [], undefined])('rejects %j (not an object)', (raw) => {
    expect(validateRule(raw, registry).ok).toBe(false)
  })

  test('a reason never repeats the owner\'s text', () => {
    const checked = validateRule(rule({ name: 'SECRET-NAME'.repeat(20) }), registry)
    expect((checked as { reason: string }).reason).not.toContain('SECRET')
  })
})

describe('fill', () => {
  const hit = { key: 'k1', title: 'Big folder', detail: '3 GB', data: { folder: '/Users/me/Downloads' } }

  test('replaces the known placeholders', () => {
    expect(fill('{{title}} — {{detail}} ({{key}}) in {{data.folder}}', hit)).toBe('Big folder — 3 GB (k1) in /Users/me/Downloads')
  })

  test('drops unknown placeholders', () => {
    expect(fill('a{{nope}}b{{data.missing}}c', hit)).toBe('abc')
  })

  test('is a single pass: a placeholder inside the hit text stays as written', () => {
    expect(fill('{{title}}', { ...hit, title: 'x {{detail}} y' })).toBe('x {{detail}} y')
  })
})
