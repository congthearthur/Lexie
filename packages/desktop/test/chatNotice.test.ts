import { describe, expect, test, vi } from 'vitest'
import { createNotice, NOTICE_MESSAGE_ID, NOTICE_TEXT, TURNED_OFF_NOTE } from '../src/chat/notice'
import { addMessage, createThreadStore } from '../src/chat/thread'
import { applySettingsPatch, type Settings } from '../src/store/settings'

const NOW = new Date(2026, 10, 5, 9, 0).getTime()
const base: Settings = { hotkey: 'Alt+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false }

function setup(initial: Partial<Settings> = {}) {
  let settings: Settings = { ...base, ...initial }
  const patches: Partial<Settings>[] = []
  const thread = createThreadStore({ now: () => NOW })
  const notice = createNotice({
    thread,
    now: () => NOW,
    settings: {
      get: () => settings,
      save: (patch) => {
        patches.push(patch)
        const next = applySettingsPatch(settings, patch)
        if (next.ok) settings = next.value
      },
    },
  })
  const noticeMessage = () => thread.get().messages.find((m) => m.id === NOTICE_MESSAGE_ID)
  return { notice, thread, patches, noticeMessage, settings: () => settings }
}

describe('the first hello in the chat', () => {
  test('is added once, as his message with a single Turn off chip', () => {
    const { notice, noticeMessage, thread } = setup()
    notice.sync()
    notice.sync()
    expect(thread.get().messages).toHaveLength(1)
    expect(noticeMessage()).toMatchObject({ from: 'ultron', text: NOTICE_TEXT, streaming: false })
    expect(noticeMessage()?.chips.map((c) => [c.id, c.label])).toEqual([['turnOff', 'Turn off']])
  })

  test('tells what he reads and that nothing happens without asking', () => {
    expect(NOTICE_TEXT).toMatch(/text of the window/i)
    expect(NOTICE_TEXT).toMatch(/this Mac/i)
    expect(NOTICE_TEXT).toMatch(/ask/i)
  })

  test('goes at the start of a chat that already has messages', () => {
    const { notice, thread } = setup()
    thread.apply((t) => addMessage(t, { id: 'x', from: 'me', text: 'hi', at: NOW, chips: [], streaming: false }, NOW))
    notice.sync()
    expect(thread.get().messages.map((m) => m.id)).toEqual([NOTICE_MESSAGE_ID, 'x'])
  })

  test('is never added for someone who already chose, either way (Review Focus 2)', () => {
    for (const awarenessChoice of ['on', 'off'] as const) {
      const { notice, thread, patches } = setup({ awarenessChoice })
      notice.sync()
      notice.panelShown()
      expect(thread.get().messages).toEqual([])
      expect(patches).toEqual([])
    }
  })

  test('is not added again once it has been shown and is gone from the chat', () => {
    const { notice, thread } = setup({ awarenessNoticeSeen: true })
    notice.sync()
    expect(thread.get().messages).toEqual([])
  })
})

describe('the panel being opened', () => {
  test('marks the hello as seen, saving only that, and only once', () => {
    const { notice, patches, settings } = setup()
    notice.panelShown()
    notice.panelShown()
    expect(patches).toEqual([{ awarenessNoticeSeen: true }])
    expect(settings().awarenessChoice).toBe('unset')
  })

  test('makes sure the message is in the chat before it is shown', () => {
    const { notice, noticeMessage } = setup()
    notice.panelShown()
    expect(noticeMessage()).toBeDefined()
  })

  test('keeps the Turn off chip afterwards, so he can still be turned off from the chat', () => {
    const { notice, noticeMessage } = setup()
    notice.sync()
    notice.panelShown()
    expect(noticeMessage()?.chips).toHaveLength(1)
  })

  test('is a no-op when it is not pending', () => {
    const { notice, patches } = setup({ awarenessNoticeSeen: true })
    notice.panelShown()
    expect(patches).toEqual([])
  })
})

describe('Turn off', () => {
  test('saves off and seen together, retires the chip with a plain note, and says it handled the press', () => {
    const { notice, patches, noticeMessage, settings } = setup()
    notice.sync()
    expect(notice.chip(NOTICE_MESSAGE_ID, 'turnOff')).toBe(true)
    expect(patches).toEqual([{ awarenessChoice: 'off', awarenessNoticeSeen: true }])
    expect(settings().awarenessChoice).toBe('off')
    expect(noticeMessage()?.chips).toEqual([])
    expect(noticeMessage()?.note).toBe(TURNED_OFF_NOTE)
  })

  test('works after the panel was opened too', () => {
    const { notice, patches } = setup()
    notice.panelShown()
    notice.chip(NOTICE_MESSAGE_ID, 'turnOff')
    expect(patches.at(-1)).toEqual({ awarenessChoice: 'off', awarenessNoticeSeen: true })
  })

  test('a second press does nothing', () => {
    const { notice, patches } = setup()
    notice.sync()
    notice.chip(NOTICE_MESSAGE_ID, 'turnOff')
    const before = patches.length
    expect(notice.chip(NOTICE_MESSAGE_ID, 'turnOff')).toBe(true)
    expect(patches).toHaveLength(before)
  })

  test('any other message is not the notice: not handled, nothing saved', () => {
    const { notice, patches } = setup()
    notice.sync()
    expect(notice.chip('some-suggestion', 'turnOff')).toBe(false)
    expect(notice.chip('some-suggestion', 'why')).toBe(false)
    expect(patches).toEqual([])
  })

  test('another chip id on the notice does nothing but is still the notice', () => {
    const { notice, patches } = setup()
    notice.sync()
    expect(notice.chip(NOTICE_MESSAGE_ID, 'action')).toBe(true)
    expect(patches).toEqual([])
  })
})

describe('listeners', () => {
  test('are told when the hello is no longer pending, and can stop listening', () => {
    const { notice } = setup()
    const listener = vi.fn()
    const stop = notice.subscribe(listener)
    notice.panelShown()
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    notice.sync()
    notice.chip(NOTICE_MESSAGE_ID, 'turnOff')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  test('pending() follows the saved settings', () => {
    const { notice } = setup()
    expect(notice.pending()).toBe(true)
    notice.panelShown()
    expect(notice.pending()).toBe(false)
  })
})
