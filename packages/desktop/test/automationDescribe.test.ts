import { describe, expect, test } from 'vitest'
import { describeRule } from '../src/automations/describe'
import type { Rule } from '../src/automations/rule'

const rule = (patch: Partial<Rule> = {}): Rule => ({
  id: 'r', name: 'n', enabled: true, origin: 'user', perDay: 1, createdAt: 1,
  trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 3 } },
  steps: [{ type: 'tell', title: 'a', detail: 'b' }], ...patch,
})
const words = (c: string, n: string): string | undefined => (c === 'files' && n === 'folder_size_over' ? 'A folder holds more than a number of gigabytes.' : undefined)

describe('describeRule', () => {
  test('reads a rule in plain words without a stray full stop before the parameters', () => {
    expect(describeRule(rule(), words)).toBe('When: A folder holds more than a number of gigabytes (folder Downloads, gigabytes 3). Then: tell you.')
  })

  test('a do step is described as asking the owner to approve it', () => {
    const steps: Rule['steps'] = [{ type: 'tell', title: 'a', detail: 'b' }, { type: 'do', connector: 'files', tool: 'move', input: { root: 'x' } }]
    expect(describeRule(rule({ steps }), words)).toContain('Then: tell you, then ask you to approve files move.')
  })

  test('empty parameters are left out, and an unknown trigger falls back to its name', () => {
    expect(describeRule(rule({ trigger: { connector: 'mail', name: 'mail_from_sender', params: { sender: '' } } }), words)).toBe('When: mail mail_from_sender. Then: tell you.')
  })
})
