import type { ApprovalState } from '@ultron/core'
import type { ModelProvider, StreamEvent } from '@ultron/core'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createSampleProposal } from '../src/approval/sample'
import { APPROVE_ARM_MS } from '../src/approval/timing'
import { registerApproval } from '../src/approvalMain'
import type { AuditEntry } from '../src/store/audit'

const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }

function setup(options: { provider?: 'ok' | 'none' } = {}) {
  const states: ApprovalState[] = []
  const audit: AuditEntry[] = []
  const events: readonly StreamEvent[] = [{ type: 'text', text: 'Shorter draft.' }, { type: 'done', stopReason: 'end_turn', usage }]
  const provider: ModelProvider = {
    id: 'fake',
    async *stream(): AsyncGenerator<StreamEvent> {
      for (const event of events) yield event
    },
  }
  const approvals = registerApproval({
    publish: (state) => states.push(state),
    services: () => ({ recordAudit: (entry: AuditEntry) => audit.push(entry) }) as never,
    getProvider: () => (options.provider === 'none' ? { ok: false, reason: 'No API key yet.' } : { ok: true, provider }),
  })
  return { approvals, states, audit }
}

describe('registerApproval', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('a request publishes its state, and approving after the arming delay runs the action once', async () => {
    const { approvals, states, audit } = setup()
    const run = vi.fn(async () => {})
    const result = approvals.requestApproval(createSampleProposal('p1'), run)
    expect(states.at(-1)).toMatchObject({ phase: 'proposed' })
    expect(approvals.hasPending()).toBe(true)
    vi.advanceTimersByTime(APPROVE_ARM_MS + 10)
    approvals.handleEvent({ id: 'p1', event: { type: 'approve', version: 1 } })
    await expect(result).resolves.toBe('done')
    expect(run).toHaveBeenCalledOnce()
    expect(states.at(-1)).toMatchObject({ phase: 'done' })
    expect(audit).toEqual([{ type: 'approval', id: 'p1', kind: 'send', outcome: 'approved', result: 'done' }])
    expect(approvals.hasPending()).toBe(false)
  })

  test('an approve that comes too early is ignored (a stray double click)', () => {
    const { approvals, states } = setup()
    void approvals.requestApproval(createSampleProposal('p1'), async () => {})
    approvals.handleEvent({ id: 'p1', event: { type: 'approve', version: 1 } })
    expect(states.at(-1)).toMatchObject({ phase: 'proposed' })
  })

  test('events for another proposal, or in a bad shape, change nothing', () => {
    const { approvals, states } = setup()
    void approvals.requestApproval(createSampleProposal('p1'), async () => {})
    const before = states.length
    vi.advanceTimersByTime(APPROVE_ARM_MS + 10)
    for (const payload of [{ id: 'other', event: { type: 'approve', version: 1 } }, null, 'approve', { id: 'p1', event: { type: 'nuke' } }, { id: 'p1' }]) {
      approvals.handleEvent(payload)
    }
    expect(states).toHaveLength(before)
  })

  test('not now denies it and records that', async () => {
    const { approvals, audit } = setup()
    const result = approvals.requestApproval(createSampleProposal('p1'), async () => {})
    approvals.handleEvent({ id: 'p1', event: { type: 'deny' } })
    await expect(result).resolves.toBe('denied')
    expect(audit[0]).toMatchObject({ outcome: 'denied' })
  })

  test('a second request waits for the first and is shown after it', async () => {
    const { approvals, states } = setup()
    const first = approvals.requestApproval(createSampleProposal('p1'), async () => {})
    void approvals.requestApproval(createSampleProposal('p2'), async () => {})
    expect(states.map((s) => s.proposal.id)).toEqual(['p1'])
    approvals.handleEvent({ id: 'p1', event: { type: 'deny' } })
    await first
    expect(states.map((s) => s.proposal.id)).toContain('p2')
  })

  test('state() is the card on screen, and undefined once it is finished', async () => {
    const { approvals } = setup()
    expect(approvals.state()).toBeUndefined()
    const result = approvals.requestApproval(createSampleProposal('p1'), async () => {})
    expect(approvals.state()).toMatchObject({ phase: 'proposed' })
    approvals.handleEvent({ id: 'p1', event: { type: 'deny' } })
    await result
    expect(approvals.state()).toBeUndefined()
  })

  test('revise rewrites the draft of the open proposal and records an ask, without any message content', async () => {
    const { approvals, audit } = setup()
    void approvals.requestApproval(createSampleProposal('p1'), async () => {})
    const reply = await approvals.revise({ id: 'p1', message: 'Hi Marie, long long draft.', tone: 'shorter' })
    expect(reply).toEqual({ ok: true, text: 'Shorter draft.' })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ type: 'ask', outcome: 'done', purpose: 'revise' })
    expect(JSON.stringify(audit)).not.toContain('Marie')
  })

  test('revise refuses a draft that is gone, a bad request, and a missing key', async () => {
    const none = setup({ provider: 'none' })
    void none.approvals.requestApproval(createSampleProposal('p1'), async () => {})
    expect(await none.approvals.revise({ id: 'p1', message: 'x', tone: 'warmer' })).toEqual({ ok: false, reason: 'No API key yet.' })
    const { approvals } = setup()
    expect(await approvals.revise({ id: 'p1', message: 'x', tone: 'warmer' })).toEqual({ ok: false, reason: 'This draft is no longer open.' })
    void approvals.requestApproval(createSampleProposal('p9'), async () => {})
    expect(await approvals.revise({ id: 'p1', message: 'x', tone: 'warmer' })).toEqual({ ok: false, reason: 'This draft is no longer open.' })
    expect(await approvals.revise('nonsense')).toEqual({ ok: false, reason: 'Payload must be an object' })
  })

  test('denyPending answers the open card with not now and records the denial', async () => {
    const { approvals, audit, states } = setup()
    const run = vi.fn(async () => {})
    const result = approvals.requestApproval(createSampleProposal('p1'), run)
    approvals.denyPending()
    await expect(result).resolves.toBe('denied')
    expect(run).not.toHaveBeenCalled()
    expect(states.at(-1)).toMatchObject({ phase: 'denied' })
    expect(audit).toEqual([{ type: 'approval', id: 'p1', kind: 'send', outcome: 'denied' }])
  })

  test('denyPending does nothing when nothing is open, and cannot stop a card already being carried out', async () => {
    const { approvals, audit } = setup()
    approvals.denyPending()
    expect(audit).toEqual([])
    let release: () => void = () => {}
    const run = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const result = approvals.requestApproval(createSampleProposal('p2'), run)
    vi.advanceTimersByTime(APPROVE_ARM_MS + 10)
    approvals.handleEvent({ id: 'p2', event: { type: 'approve', version: 1 } })
    approvals.denyPending()
    release()
    await expect(result).resolves.toBe('done')
    expect(run).toHaveBeenCalledOnce()
  })
})
