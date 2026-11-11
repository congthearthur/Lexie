import { describe, expect, test } from 'vitest'
import { createRegistry, listTriggers, type Connector, type ImmediateTool, type Trigger } from '../src'

const tool: ImmediateTool = {
  name: 'list', description: 'List', dataClass: 'work', kind: 'read',
  input: { type: 'object', properties: {}, required: [] },
  run: async () => ({ ok: true, text: '' }),
}
const trigger = (name: string): Trigger => ({
  name, description: `The ${name} trigger`, input: { type: 'object', properties: {}, required: [] },
  check: async () => [],
})
const connector = (id: string, triggers?: readonly Trigger[]): Connector => ({ id, name: id, tools: [tool], ...(triggers ? { triggers } : {}) })

describe('connector triggers', () => {
  test('listTriggers returns each declared trigger with its connector id, and nothing for connectors without any', () => {
    const big = trigger('folder_size_over')
    const registry = createRegistry([connector('files', [big, trigger('disk_nearly_full')]), connector('mail')])
    const refs = listTriggers(registry)
    expect(refs.map((r) => `${r.connector}.${r.trigger.name}`)).toEqual(['files.folder_size_over', 'files.disk_nearly_full'])
    expect(refs[0]!.trigger).toBe(big)
  })

  test('findTrigger looks one up by connector and name', () => {
    const registry = createRegistry([connector('files', [trigger('folder_size_over')])])
    expect(registry.findTrigger('files', 'folder_size_over')?.trigger.name).toBe('folder_size_over')
    expect(registry.findTrigger('files', 'nope')).toBeUndefined()
    expect(registry.findTrigger('mail', 'folder_size_over')).toBeUndefined()
  })

  test('a trigger name the model API would not allow is refused at start-up', () => {
    expect(() => createRegistry([connector('files', [trigger('bad name!')])])).toThrow(/Trigger name/)
  })

  test('two triggers with the same name in one connector are refused', () => {
    expect(() => createRegistry([connector('files', [trigger('a'), trigger('a')])])).toThrow(/Duplicate trigger/)
  })

  test('tools() lists every tool with its connector id, in connector order', () => {
    const registry = createRegistry([connector('files'), connector('mail')])
    expect(registry.tools().map((t) => `${t.connector.id}.${t.tool.name}`)).toEqual(['files.list', 'mail.list'])
  })
})
