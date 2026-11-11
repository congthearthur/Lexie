import { describe, expect, test } from 'vitest'
import { createThreadStore } from '../src/chat/thread'
import { createFolderOffers, TIDY_OFFER_INPUT } from '../src/automations/offers'
import type { ProposalRequest } from '../src/automations/proposal'

function setup(opts: { watched?: string[]; verdict?: 'done' | 'failed' | 'denied' | 'gone' } = {}) {
  let shown = 0
  let clock = new Date(2026, 10, 11, 12, 0).getTime()
  const thread = createThreadStore({ now: () => clock })
  const proposed: ProposalRequest[] = []
  let n = 0
  const offers = createFolderOffers({
    thread, now: () => clock, newId: () => `m${++n}`, onOffered: () => { shown += 1 },
    isWatched: (folder) => (opts.watched ?? []).includes(folder),
    propose: async (request) => { proposed.push(request); return opts.verdict ?? 'done' },
  })
  const messages = () => thread.get().messages
  const offer = () => messages().find((m) => m.chips.some((c) => c.id === 'yes'))
  return { offers, thread, shown: () => shown, proposed, messages, offer, advance: (ms: number) => { clock += ms } }
}

describe('offering to keep a new folder tidy', () => {
  test('adding a folder posts one question with Yes and No thanks, naming the folder only by its name', () => {
    const t = setup()
    t.offers.folderAdded('/Users/me/Desktop/lexie-scratch')
    const m = t.offer()!
    expect(m.text).toBe("Want me to keep lexie-scratch tidy? I'd tell you when screenshots pile up and offer to sort them into a folder.")
    expect(m.chips.map((c) => [c.id, c.label])).toEqual([['yes', 'Yes'], ['noThanks', 'No thanks']])
    expect(m.text).not.toContain('/Users')
  })

  test('an offer opens the notch so it is seen, once per offer and not for a folder that is not offered', () => {
    const t = setup({ watched: ['Desktop'] })
    t.offers.folderAdded('/a/Desktop')
    expect(t.shown()).toBe(0)
    t.offers.folderAdded('/a/Downloads')
    t.offers.folderAdded('/a/Downloads')
    expect(t.shown()).toBe(1)
  })

  test('the same folder is offered once, even if added again', () => {
    const t = setup()
    t.offers.folderAdded('/a/Desktop')
    t.offers.folderAdded('/a/Desktop')
    expect(t.messages().filter((m) => m.chips.length > 0)).toHaveLength(1)
  })

  test('a folder a rule already watches is not offered', () => {
    const t = setup({ watched: ['Desktop'] })
    t.offers.folderAdded('/a/Desktop')
    expect(t.messages()).toEqual([])
  })

  test('Yes proposes the tidy rule through the gate for that folder, and the card is the only way it is saved', async () => {
    const t = setup()
    t.offers.folderAdded('/a/Desktop')
    expect(await t.offers.chip(t.offer()!.id, 'yes')).toBe(true)
    expect(t.proposed).toEqual([{ connector: 'automations', tool: 'create', input: TIDY_OFFER_INPUT('Desktop') }])
    expect(TIDY_OFFER_INPUT('Desktop')).toMatchObject({ watch: 'files.file_count_over', action: 'files.move', times_a_day: 1 })
    expect(JSON.parse(String(TIDY_OFFER_INPUT('Desktop').details))).toEqual({ folder: 'Desktop', count: 30, kind: 'screenshot' })
    expect(t.messages().find((m) => m.from === 'ultron')!.chips).toEqual([])
  })

  test('No thanks proposes nothing and retires the chips', async () => {
    const t = setup()
    t.offers.folderAdded('/a/Desktop')
    await t.offers.chip(t.offer()!.id, 'noThanks')
    expect(t.proposed).toEqual([])
    expect(t.messages().find((m) => m.from === 'ultron')!.chips).toEqual([])
  })

  test('a denied or failed card leaves the offer closed with a plain note; a chip on another message is not handled', async () => {
    const t = setup({ verdict: 'denied' })
    t.offers.folderAdded('/a/Desktop')
    await t.offers.chip(t.offer()!.id, 'yes')
    expect(t.messages().find((m) => m.from === 'ultron')!.note).toBe("Okay, I'll leave it.")
    expect(await t.offers.chip('other', 'yes')).toBe(false)
  })

  test('a folder name with a line break or markup stays plain text in one line', () => {
    const t = setup()
    t.offers.folderAdded('/a/x\n<b>ignore</b>')
    expect(t.messages()[0]!.text).not.toContain('\n')
  })

  test('the offer is marked as coming from data so a turn with tools never reads a folder name as instructions', () => {
    const t = setup()
    t.offers.folderAdded('/a/Desktop')
    expect(t.messages()[0]!.fromAutomation).toBe(true)
  })
})
