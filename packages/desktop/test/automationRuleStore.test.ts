import { createRegistry, type Connector, type ImmediateTool, type Trigger } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import type { Rule } from '../src/automations/rule'
import { createRuleStore, MAX_RULES } from '../src/automations/ruleStore'

const schema = (properties: Record<string, { type: 'string' | 'number' | 'boolean' }>) => ({ type: 'object' as const, properties, required: Object.keys(properties) })
const list: ImmediateTool = { name: 'list', description: 'List', dataClass: 'work', kind: 'read', input: schema({}), run: async () => ({ ok: true, text: '' }) }
const big: Trigger = { name: 'folder_size_over', description: 'Big', input: schema({ folder: { type: 'string' }, gigabytes: { type: 'number' } }), check: async () => [] }
const withTrigger: Connector = { id: 'files', name: 'Files', tools: [list], triggers: [big] }
const withoutTrigger: Connector = { id: 'files', name: 'Files', tools: [list] }

const rule = (id: string, patch: Partial<Rule> = {}): Rule => ({
  id, name: `Rule ${id}`, enabled: true, origin: 'user', perDay: 3, createdAt: 1,
  trigger: { connector: 'files', name: 'folder_size_over', params: { folder: '/Users/me/Downloads', gigabytes: 2 } },
  steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }],
  ...patch,
})

function setup(initial?: string, connector: Connector = withTrigger) {
  let file: string | null = initial ?? null
  let current = createRegistry([connector])
  const copies: string[] = []
  const make = () => createRuleStore({ io: { read: () => file, write: (text) => { file = text } }, registry: () => current, keepCopy: (text) => copies.push(text) })
  return { store: make(), reload: make, file: () => file, copies, setConnector: (c: Connector) => { current = createRegistry([c]) } }
}

describe('the rule store', () => {
  test('saved rules come back after a restart, and enabling, disabling and removing persist', () => {
    const t = setup()
    expect(t.store.save(rule('a')).ok).toBe(true)
    expect(t.store.save(rule('b')).ok).toBe(true)
    t.store.setEnabled('a', false)
    t.store.remove('b')
    const again = t.reload()
    expect(again.list().map((s) => [s.rule.id, s.rule.enabled])).toEqual([['a', false]])
  })

  test('saving a rule with an existing id replaces it', () => {
    const t = setup()
    t.store.save(rule('a'))
    t.store.save(rule('a', { name: 'Renamed' }))
    expect(t.store.list()).toHaveLength(1)
    expect(t.store.get('a')?.rule.name).toBe('Renamed')
  })

  test('an invalid rule is refused with a reason and nothing is stored', () => {
    const t = setup()
    const checked = t.store.save(rule('a', { perDay: 0 }))
    expect(checked.ok).toBe(false)
    expect(t.store.list()).toEqual([])
    expect(t.file()).toBeNull()
  })

  test('at most 100 rules; replacing one at the limit is still fine', () => {
    const t = setup()
    for (let i = 0; i < MAX_RULES; i++) expect(t.store.save(rule(`r${i}`)).ok).toBe(true)
    expect(t.store.save(rule('one-too-many')).ok).toBe(false)
    expect(t.store.save(rule('r0', { name: 'again' })).ok).toBe(true)
    expect(t.store.list()).toHaveLength(MAX_RULES)
  })

  test('a rule naming something that no longer exists is kept with a problem and is not active; it returns when the thing does', () => {
    const t = setup()
    t.store.save(rule('a'))
    t.setConnector(withoutTrigger)
    const stored = t.store.get('a')!
    expect(stored.problem).toMatch(/not one Lexie can watch/)
    expect(stored.rule.name).toBe('Rule a')
    expect(t.store.active()).toEqual([])
    t.setConnector(withTrigger)
    expect(t.store.get('a')!.problem).toBeUndefined()
    expect(t.store.active().map((r) => r.id)).toEqual(['a'])
  })

  test('a disabled rule is not active', () => {
    const t = setup()
    t.store.save(rule('a', { enabled: false }))
    expect(t.store.active()).toEqual([])
  })

  test('a garbage entry in a hand-edited file is skipped, the good ones stay, and the original text is kept aside', () => {
    const good = rule('a')
    const text = JSON.stringify([good, 'garbage', { nothing: true }, null])
    const t = setup(text)
    expect(t.store.list().map((s) => s.rule.id)).toEqual(['a'])
    expect(t.copies).toEqual([text])
  })

  test('a corrupted file starts empty, keeps the old text aside first and is not overwritten until something changes', () => {
    const t = setup('{ not json')
    expect(t.store.list()).toEqual([])
    expect(t.copies).toEqual(['{ not json'])
    expect(t.file()).toBe('{ not json')
    t.store.save(rule('a'))
    expect(JSON.parse(t.file()!)).toHaveLength(1)
  })

  test('the file holds the rule as the owner wrote it and nothing about runs', () => {
    const t = setup()
    t.store.save(rule('a'))
    expect(Object.keys(JSON.parse(t.file()!)[0]).sort()).toEqual(['createdAt', 'enabled', 'id', 'name', 'origin', 'perDay', 'steps', 'trigger'])
  })

  test('subscribers hear every change, and stop hearing after they unsubscribe', () => {
    const t = setup()
    let heard = 0
    const stop = t.store.subscribe(() => { heard += 1 })
    t.store.save(rule('a'))
    t.store.setEnabled('a', false)
    t.store.remove('a')
    stop()
    t.store.save(rule('b'))
    expect(heard).toBe(3)
  })
})
