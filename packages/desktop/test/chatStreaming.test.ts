import { describe, expect, test, vi } from 'vitest'
import { streamIntoMessage } from '../src/chat/streaming'
import { addMessage, createThreadStore, type ThreadMessage } from '../src/chat/thread'

const NOW = new Date(2026, 10, 4, 9, 40).getTime()
const empty: ThreadMessage = { id: 'a', from: 'ultron', text: '', at: NOW, chips: [], streaming: true }

function setup() {
  const store = createThreadStore({ now: () => NOW })
  store.apply((t) => addMessage(t, empty, NOW))
  return { store, text: () => store.get().messages[0]! }
}

describe('streamIntoMessage', () => {
  test('deltas build the text and done ends the stream, once, with the stop reason', () => {
    const { store, text } = setup()
    const onDone = vi.fn()
    const emit = streamIntoMessage(store, 'a', onDone)
    emit({ id: 'q', type: 'delta', text: 'Hel' })
    emit({ id: 'q', type: 'delta', text: 'lo' })
    emit({ id: 'q', type: 'done', stopReason: 'end_turn' })
    expect(text()).toMatchObject({ text: 'Hello', streaming: false })
    expect(onDone).toHaveBeenCalledWith('end_turn')
  })

  test('an error before any text becomes the text; after some text it is added under it', () => {
    const first = setup()
    streamIntoMessage(first.store, 'a')({ id: 'q', type: 'error', message: 'No API key yet.', retryable: false })
    expect(first.text()).toMatchObject({ text: 'No API key yet.', streaming: false })
    const second = setup()
    const emit = streamIntoMessage(second.store, 'a')
    emit({ id: 'q', type: 'delta', text: 'Partly' })
    emit({ id: 'q', type: 'error', message: 'Connection lost.', retryable: true })
    expect(second.text().text).toBe('Partly\n\nConnection lost.')
  })

  test('cancelling before any text says so', () => {
    const { store, text } = setup()
    streamIntoMessage(store, 'a')({ id: 'q', type: 'cancelled' })
    expect(text()).toMatchObject({ text: 'Cancelled.', streaming: false })
  })
})
