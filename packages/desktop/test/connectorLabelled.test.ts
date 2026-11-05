import { describe, expect, test } from 'vitest'
import { labelByAccount } from '../src/connectors/labelled'

const item = (name: string, source: string, isDefault = false) => ({ name, source, isDefault })

describe('labelByAccount', () => {
  test('leaves a unique name as it is', () => {
    expect(labelByAccount([item('Home', 'iCloud'), item('Work', 'iCloud')]).map((e) => e.label)).toEqual(['Home', 'Work'])
  })

  test('adds the account when a name repeats across accounts', () => {
    expect(labelByAccount([item('Calendar', 'iCloud'), item('Calendar', 'Exchange')]).map((e) => e.label)).toEqual(['Calendar (iCloud)', 'Calendar (Exchange)'])
  })

  test('numbers lists that still collide after the account is added, so every label is unique', () => {
    const labels = labelByAccount([item('Calendar', 'Google'), item('Calendar', 'Google'), item('Home', 'iCloud')]).map((e) => e.label)
    expect(labels).toEqual(['Calendar (Google) #1', 'Calendar (Google) #2', 'Home'])
    expect(new Set(labels).size).toBe(labels.length)
  })
})
