import { describe, expect, test } from 'vitest'
import { createThreadExposure } from '../src/chat/exposure'
import type { ThreadMessage } from '../src/chat/thread'

const message = (id: string): ThreadMessage => ({ id, from: 'ultron', text: `private ${id}`, at: 1, chips: [], streaming: false })

function setup() {
  let messages: readonly ThreadMessage[] = [message('a')]
  const sent: (readonly ThreadMessage[])[] = []
  const exposure = createThreadExposure({ messages: () => messages, send: (m) => sent.push(m) })
  return { exposure, sent, set: (next: readonly ThreadMessage[]) => (messages = next) }
}

describe('createThreadExposure', () => {
  test('the page gets nothing while the panel is closed, not even when the chat changes or the page is ready', () => {
    const { exposure, sent } = setup()
    exposure.changed()
    exposure.pageReady()
    expect(sent).toEqual([])
  })

  test('opening sends the chat once; changes then follow', () => {
    const { exposure, sent, set } = setup()
    exposure.setOpen(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.map((m) => m.id)).toEqual(['a'])
    set([message('a'), message('b')])
    exposure.changed()
    expect(sent.at(-1)?.map((m) => m.id)).toEqual(['a', 'b'])
  })

  test('closing sends an empty chat so nothing stays on the page', () => {
    const { exposure, sent } = setup()
    exposure.setOpen(true)
    exposure.setOpen(false)
    expect(sent.at(-1)).toEqual([])
    exposure.changed()
    expect(sent).toHaveLength(2)
  })

  test('opening twice in a row sends once', () => {
    const { exposure, sent } = setup()
    exposure.setOpen(true)
    exposure.setOpen(true)
    expect(sent).toHaveLength(1)
  })

  test('a page that reloads while open gets the chat again', () => {
    const { exposure, sent } = setup()
    exposure.setOpen(true)
    exposure.pageReady()
    expect(sent).toHaveLength(2)
  })
})
