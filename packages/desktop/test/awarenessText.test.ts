import { describe, expect, test } from 'vitest'
import { trimAtWord } from '../src/awareness/text'

describe('trimAtWord', () => {
  test('leaves text that already fits', () => {
    expect(trimAtWord('Summarise this page', 40)).toBe('Summarise this page')
    expect(trimAtWord('exactly ten', 11)).toBe('exactly ten')
  })

  test('cuts at a word boundary and adds an ellipsis, never mid-word', () => {
    const text = 'Preview has a long French PDF on Vietnamese labour law open'
    expect(trimAtWord(text, 28)).toBe('Preview has a long French…')
    expect(trimAtWord(text, 30)).toBe('Preview has a long French PDF…')
    expect(trimAtWord(text, 30).length).toBeLessThanOrEqual(30)
  })

  test('drops trailing punctuation and spaces before the ellipsis', () => {
    expect(trimAtWord('An unanswered email from Marie, asking about renewal terms', 36)).toBe(
      'An unanswered email from Marie…',
    )
    expect(trimAtWord('First part - second part here', 14)).toBe('First part…')
  })

  test('hard-cuts a single long word, still within the limit', () => {
    const result = trimAtWord('x'.repeat(100), 20)
    expect(result).toHaveLength(20)
    expect(result.endsWith('…')).toBe(true)
  })

  test('never exceeds the limit, whatever the input', () => {
    for (let max = 2; max < 60; max += 7) {
      expect(trimAtWord('alpha beta gamma delta epsilon zeta eta theta', max).length).toBeLessThanOrEqual(max)
    }
  })

  test('returns just an ellipsis when not even one word fits sensibly', () => {
    expect(trimAtWord('abc', 1)).toBe('…')
  })
})
