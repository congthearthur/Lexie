import { describe, expect, test } from 'vitest'
import type { FileEntry } from '../src/connectors/files/client'
import { displayName, lineList, planTidy } from '../src/connectors/files/tidy'

const entry = (name: string, kind: FileEntry['kind'], bytes = 10): FileEntry => ({ path: `/r/${name}`, name, bytes, modifiedAt: 1, kind })

describe('planTidy', () => {
  test('screenshots go to Screenshots and installers to Installers; everything else stays where it is', () => {
    const moves = planTidy([entry('b.png', 'screenshot'), entry('a.png', 'screenshot'), entry('x.dmg', 'installer'), entry('doc.pdf', 'document'), entry('p.jpg', 'image'), entry('z.zip', 'archive'), entry('m.bin', 'other')], '/r')
    expect(moves).toEqual([
      { from: '/r/a.png', toFolder: '/r/Screenshots' },
      { from: '/r/b.png', toFolder: '/r/Screenshots' },
      { from: '/r/x.dmg', toFolder: '/r/Installers' },
    ])
  })

  test('is deterministic: the same files in any order give the same plan', () => {
    const files = [entry('c.png', 'screenshot'), entry('a.dmg', 'installer'), entry('b.png', 'screenshot')]
    expect(planTidy([...files].reverse(), '/r')).toEqual(planTidy(files, '/r'))
  })

  test('nothing to tidy gives an empty plan', () => {
    expect(planTidy([entry('doc.pdf', 'document')], '/r')).toEqual([])
  })
})

describe('displayName', () => {
  test('puts a name on one line: line breaks and control characters cannot split or hide a line, and long names are cut', () => {
    expect(displayName('a\nb\r\nc')).toBe('a␊b␊c')
    expect(displayName('tab\there\u0000')).toBe('tab here')
    expect(displayName('x'.repeat(300))).toHaveLength(120)
  })
})

describe('lineList', () => {
  test('gives one unique single-line text per item, even when two names look the same on one line', () => {
    const lines = lineList(['a\nb', 'a␊b', 'plain'], (name) => `${displayName(name)} → Screenshots`)
    expect(new Set(lines).size).toBe(3)
    expect(lines.every((line) => !line.includes('\n'))).toBe(true)
    expect(lines[0]).toBe('a␊b → Screenshots')
  })

  test('is stable: asking again for the same items gives the same lines', () => {
    const names = ['q\nr', 'q␊r']
    expect(lineList(names, displayName)).toEqual(lineList(names, displayName))
  })
})
