import { describe, expect, test } from 'vitest'
import {
  createRegistry,
  MAX_INPUT_STRING,
  validateInput,
  type Connector,
  type GatedTool,
  type ImmediateTool,
  type InputSchema,
} from '../src/connectors'

const schema: InputSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    count: { type: 'number' },
    flag: { type: 'boolean' },
    mode: { type: 'string', enum: ['a', 'b'] },
  },
  required: ['title'],
}

describe('validateInput', () => {
  test('accepts a valid object and returns it', () => {
    expect(validateInput(schema, { title: 'x', count: 2, flag: true, mode: 'a' })).toEqual({
      ok: true,
      value: { title: 'x', count: 2, flag: true, mode: 'a' },
    })
  })

  test('optional keys may be left out', () => {
    expect(validateInput(schema, { title: 'x' })).toEqual({ ok: true, value: { title: 'x' } })
  })

  test('rejects anything that is not a plain object', () => {
    for (const bad of [null, undefined, 'x', 3, [], true]) expect(validateInput(schema, bad).ok).toBe(false)
  })

  test('rejects a missing required key and names it', () => {
    const result = validateInput(schema, { count: 1 })
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).toContain('title')
  })

  test('rejects a wrong type for each type', () => {
    expect(validateInput(schema, { title: 5 }).ok).toBe(false)
    expect(validateInput(schema, { title: 'x', count: '2' }).ok).toBe(false)
    expect(validateInput(schema, { title: 'x', flag: 'yes' }).ok).toBe(false)
    expect(validateInput(schema, { title: 'x', count: Number.NaN }).ok).toBe(false)
  })

  test('rejects a value outside an enum', () => {
    expect(validateInput(schema, { title: 'x', mode: 'c' }).ok).toBe(false)
  })

  test('rejects an unknown extra key, so a model cannot smuggle fields in', () => {
    const result = validateInput(schema, { title: 'x', sneaky: 'y' })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('sneaky')
  })

  test('rejects a string longer than the limit', () => {
    expect(validateInput(schema, { title: 'x'.repeat(MAX_INPUT_STRING) }).ok).toBe(true)
    expect(validateInput(schema, { title: 'x'.repeat(MAX_INPUT_STRING + 1) }).ok).toBe(false)
  })

  test('a failure reason never repeats the offending value', () => {
    const reason = JSON.stringify(validateInput(schema, { title: 'x', mode: 'SECRET-VALUE' }))
    expect(reason).not.toContain('SECRET-VALUE')
  })
})

const readTool = (name = 'list'): ImmediateTool => ({
  name,
  description: 'List things',
  kind: 'read',
  dataClass: 'personal',
  input: { type: 'object', properties: {} },
  run: async () => ({ ok: true, text: 'none' }),
})

const writeTool = (name = 'create'): GatedTool => ({
  name,
  description: 'Create a thing',
  kind: 'write',
  dataClass: 'personal',
  input: schema,
  propose: () => ({ question: 'Add it?', primaryLabel: 'Add', doneMessage: 'Added', external: false, fields: [] }),
  commit: async () => ({ ok: true, text: 'ok' }),
})

const connector = (tools: Connector['tools'], id = 'things'): Connector => ({ id, name: 'Things', tools })

describe('createRegistry', () => {
  test('lists definitions named connector_tool, in order, with the schema', () => {
    const registry = createRegistry([connector([readTool(), writeTool()])])
    expect(registry.definitions().map((d) => d.name)).toEqual(['things_list', 'things_create'])
    expect(registry.definitions()[1]).toMatchObject({ description: 'Create a thing', inputSchema: schema })
  })

  test('find returns the connector and tool, and undefined for unknown or malformed names', () => {
    const registry = createRegistry([connector([readTool(), writeTool()])])
    expect(registry.find('things_create')?.tool.kind).toBe('write')
    expect(registry.find('things_create')?.connector.id).toBe('things')
    for (const bad of ['things_nope', 'nope_create', '', 'things.create', 'things_create ']) {
      expect(registry.find(bad)).toBeUndefined()
    }
  })

  test('refuses two tools with the same name', () => {
    expect(() => createRegistry([connector([readTool('x'), readTool('x')])])).toThrow(/duplicate/i)
    expect(() => createRegistry([connector([readTool('x')], 'a'), connector([readTool('x')], 'a')])).toThrow(/duplicate/i)
  })

  test('refuses a name with characters the model API does not allow', () => {
    expect(() => createRegistry([connector([readTool('bad name')])])).toThrow(/name/i)
    expect(() => createRegistry([connector([readTool('bad.name')])])).toThrow(/name/i)
    expect(() => createRegistry([connector([readTool('x')], 'bad id')])).toThrow(/name/i)
  })

  test('refuses a tool whose kind disagrees with its shape', () => {
    const readWithPropose = { ...readTool(), propose: writeTool().propose } as unknown as ImmediateTool
    const writeWithRun = { ...writeTool(), run: readTool().run } as unknown as GatedTool
    const writeWithoutCommit = { ...writeTool(), commit: undefined } as unknown as GatedTool
    const readWithoutRun = { ...readTool(), run: undefined } as unknown as ImmediateTool
    for (const tool of [readWithPropose, writeWithRun, writeWithoutCommit, readWithoutRun]) {
      expect(() => createRegistry([connector([tool])])).toThrow(/kind/i)
    }
  })

  test('refuses a tool whose kind is not an action kind', () => {
    const odd = { ...readTool(), kind: 'sudo' } as unknown as ImmediateTool
    expect(() => createRegistry([connector([odd])])).toThrow(/kind/i)
  })

  test('an empty registry is fine and offers no tools', () => {
    expect(createRegistry([]).definitions()).toEqual([])
  })
})
