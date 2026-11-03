const ELLIPSIS = '…'
const TRAILING_PUNCTUATION = /[\s,;:\-–—.]+$/

/**
 * Shortens `value` to at most `max` characters, cutting at a word boundary and ending with an
 * ellipsis. Only a single word longer than the limit is cut inside the word.
 */
export function trimAtWord(value: string, max: number): string {
  if (value.length <= max) return value
  const room = Math.max(0, max - ELLIPSIS.length)
  const head = value.slice(0, room)
  const boundary = /\s/.test(value[room] ?? '') ? room : head.lastIndexOf(' ')
  const kept = (boundary > 0 ? value.slice(0, boundary) : head).replace(TRAILING_PUNCTUATION, '')
  return `${kept}${ELLIPSIS}`
}
