import { describe, expect, test, vi } from 'vitest'
import {
  addMessage,
  appendText,
  createThreadStore,
  dayKey,
  emptyThread,
  finishMessage,
  MAX_THREAD_MESSAGES,
  removeChip,
  retireChips,
  rollDay,
  setChips,
  setNote,
  type ThreadMessage,
} from '../src/chat/thread'

const at = (day: number, hour: number, minute = 0): number => new Date(2026, 10, day, hour, minute).getTime()
const message = (id: string, extra: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id,
  from: 'ultron',
  text: `text ${id}`,
  at: at(4, 9),
  chips: [],
  streaming: false,
  ...extra,
})

describe('dayKey', () => {
  test('is the local date', () => {
    expect(dayKey(at(4, 23, 59))).toBe('2026-11-04')
    expect(dayKey(at(5, 0, 1))).toBe('2026-11-05')
  })
})

describe('addMessage', () => {
  test('keeps the newest 200', () => {
    let thread = emptyThread(at(4, 9))
    for (let i = 0; i < MAX_THREAD_MESSAGES + 5; i += 1) thread = addMessage(thread, message(`m${i}`), at(4, 9))
    expect(thread.messages).toHaveLength(MAX_THREAD_MESSAGES)
    expect(thread.messages[0]?.id).toBe('m5')
    expect(thread.messages.at(-1)?.id).toBe(`m${MAX_THREAD_MESSAGES + 4}`)
  })

  test('never mutates the thread it was given', () => {
    const before = emptyThread(at(4, 9))
    const frozen = Object.freeze({ ...before, messages: Object.freeze([...before.messages]) })
    const after = addMessage(frozen, message('a'), at(4, 9))
    expect(frozen.messages).toHaveLength(0)
    expect(after.messages).toHaveLength(1)
  })
})

describe('streaming', () => {
  const start = addMessage(emptyThread(at(4, 9)), message('s', { text: '', streaming: true }), at(4, 9))

  test('appendText adds to a streaming message only', () => {
    const grown = appendText(appendText(start, 's', 'Hel'), 's', 'lo')
    expect(grown.messages[0]?.text).toBe('Hello')
    const done = finishMessage(grown, 's')
    expect(done.messages[0]?.streaming).toBe(false)
    expect(appendText(done, 's', '!').messages[0]?.text).toBe('Hello')
  })

  test('finishMessage fills an empty message with the fallback, and leaves written text alone', () => {
    expect(finishMessage(start, 's', 'Cancelled.').messages[0]?.text).toBe('Cancelled.')
    const written = appendText(start, 's', 'Hi')
    expect(finishMessage(written, 's', 'Cancelled.').messages[0]?.text).toBe('Hi')
  })

  test('appendText on an unknown id changes nothing', () => {
    expect(appendText(start, 'nope', 'x')).toBe(start)
  })
})

describe('retireChips', () => {
  test('removes the chips and sets the note', () => {
    const chip = { id: 'action' as const, label: 'Summarise', primary: true }
    const thread = addMessage(emptyThread(at(4, 9)), message('a', { chips: [chip] }), at(4, 9))
    const retired = retireChips(thread, 'a', 'No longer available')
    expect(retired.messages[0]?.chips).toEqual([])
    expect(retired.messages[0]?.note).toBe('No longer available')
  })
})

describe('rollDay', () => {
  const full = addMessage(addMessage(emptyThread(at(4, 9)), message('old'), at(4, 9)), message('live', { streaming: true }), at(4, 9))

  test('empties the thread after local midnight', () => {
    const next = rollDay(addMessage(emptyThread(at(4, 9)), message('old'), at(4, 9)), at(5, 0, 1))
    expect(next.day).toBe('2026-11-05')
    expect(next.messages).toEqual([])
  })

  test('keeps a message that is still streaming', () => {
    const next = rollDay(full, at(5, 0, 1))
    expect(next.messages.map((m) => m.id)).toEqual(['live'])
  })

  test('is the same thread within the day', () => {
    expect(rollDay(full, at(4, 23, 59))).toBe(full)
  })
})

describe('createThreadStore', () => {
  test('rolls the day on apply and tells subscribers', () => {
    let clock = at(4, 23, 58)
    const store = createThreadStore({ now: () => clock })
    const listener = vi.fn()
    store.subscribe(listener)
    store.apply((t) => addMessage(t, message('a'), clock))
    expect(listener).toHaveBeenCalledTimes(1)
    clock = at(5, 0, 2)
    store.apply((t) => addMessage(t, message('b'), clock))
    expect(store.get().day).toBe('2026-11-05')
    expect(store.get().messages.map((m) => m.id)).toEqual(['b'])
  })

  test('roll() empties yesterday without any other change, and says so', () => {
    let clock = at(4, 9)
    const store = createThreadStore({ now: () => clock })
    store.apply((t) => addMessage(t, message('a'), clock))
    const listener = vi.fn()
    store.subscribe(listener)
    store.roll()
    expect(listener).not.toHaveBeenCalled()
    clock = at(5, 8)
    store.roll()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.get().messages).toEqual([])
  })

  test('an unsubscribed listener is not called', () => {
    const store = createThreadStore({ now: () => at(4, 9) })
    const listener = vi.fn()
    store.subscribe(listener)()
    store.apply((t) => t)
    store.apply((t) => addMessage(t, message('a'), at(4, 9)))
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('chips', () => {
  const why = { id: 'why' as const, label: 'Why?', primary: false }
  const action = { id: 'action' as const, label: 'Summarise', primary: true }
  const withChips = addMessage(emptyThread(at(4, 9)), message('a', { chips: [action, why] }), at(4, 9))

  test('removeChip drops one chip and keeps the others', () => {
    expect(removeChip(withChips, 'a', 'why').messages[0]?.chips).toEqual([action])
  })

  test('setChips replaces them', () => {
    expect(setChips(withChips, 'a', []).messages[0]?.chips).toEqual([])
  })

  test('both leave an unknown id alone', () => {
    expect(removeChip(withChips, 'zzz', 'why')).toBe(withChips)
    expect(setChips(withChips, 'zzz', [])).toBe(withChips)
  })
})

describe('setNote', () => {
  const thread = addMessage(emptyThread(at(4, 9)), message('a', { note: 'Working on it…' }), at(4, 9))

  test('sets and clears a note without touching the chips', () => {
    expect(setNote(thread, 'a', 'Already handled').messages[0]?.note).toBe('Already handled')
    expect(setNote(thread, 'a', undefined).messages[0]?.note).toBeUndefined()
    expect(setNote(thread, 'zzz', 'x')).toBe(thread)
  })
})

describe('a waiting approval is never dropped', () => {
  const card = (phase: 'proposed' | 'editing' | 'working' | 'done' | 'denied'): ThreadMessage =>
    message(`ap-${phase}`, { text: '', approval: { proposalId: phase, version: 1, phase, mode: 'review', eyebrow: '', title: '', fields: [], primaryLabel: null, canEdit: false, canDeny: false, mood: 'careful', failed: false } })

  test('rollDay keeps an approval that is waiting, being edited or working, and drops a finished one', () => {
    let thread = emptyThread(at(4, 23))
    for (const phase of ['proposed', 'editing', 'working', 'done', 'denied'] as const) thread = addMessage(thread, card(phase), at(4, 23))
    expect(rollDay(thread, at(5, 0, 5)).messages.map((m) => m.id)).toEqual(['ap-proposed', 'ap-editing', 'ap-working'])
  })

  test('the 200 message limit never drops a waiting approval, however old', () => {
    let thread = addMessage(emptyThread(at(4, 9)), card('proposed'), at(4, 9))
    for (let i = 0; i < MAX_THREAD_MESSAGES + 20; i += 1) thread = addMessage(thread, message(`m${i}`), at(4, 9))
    expect(thread.messages).toHaveLength(MAX_THREAD_MESSAGES)
    expect(thread.messages[0]?.id).toBe('ap-proposed')
    expect(thread.messages.at(-1)?.id).toBe(`m${MAX_THREAD_MESSAGES + 19}`)
  })

  test('a finished approval is trimmed like any other message', () => {
    let thread = addMessage(emptyThread(at(4, 9)), card('done'), at(4, 9))
    for (let i = 0; i < MAX_THREAD_MESSAGES; i += 1) thread = addMessage(thread, message(`m${i}`), at(4, 9))
    expect(thread.messages.some((m) => m.id === 'ap-done')).toBe(false)
  })
})
