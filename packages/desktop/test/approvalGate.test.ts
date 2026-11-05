import type { ActionProposal, ApprovalState } from '@ultron/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createApprovalGate } from '../src/approval/gate'
import type { ApprovalAuditEntry } from '../src/store/audit'

function proposal(id = 'p1'): ActionProposal {
  return {
    id,
    version: 1,
    kind: 'send',
    dataClass: 'personal',
    question: 'May I send this for you?',
    primaryLabel: 'Send it',
    doneMessage: 'Email sent',
    external: true,
    fields: [
      { key: 'to', label: 'To', value: 'marie@acme.com', editable: 'addresses' },
      { key: 'message', label: 'Message', value: 'Hi Marie', editable: 'multiline' },
    ],
  }
}

function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup() {
  const states: ApprovalState[] = []
  const records: ApprovalAuditEntry[] = []
  const gate = createApprovalGate({
    publish: (state) => states.push(state),
    record: (entry) => records.push(entry),
    armMs: 0,
  })
  const phases = () => states.map((s) => s.phase)
  const send = (id: string, event: unknown) => gate.handle({ id, event })
  return { gate, states, records, phases, send }
}

afterEach(() => vi.restoreAllMocks())

describe('approving', () => {
  test('runs the action once and walks proposed → approved → working → done', async () => {
    const { gate, phases, records, send } = setup()
    const execute = vi.fn(async () => {})
    const result = gate.request(proposal(), execute)
    send('p1', { type: 'approve', version: 1 })
    expect(await result).toBe('done')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(phases()).toEqual(['proposed', 'approved', 'working', 'done'])
    expect(records).toEqual([{ type: 'approval', id: 'p1', kind: 'send', outcome: 'approved', result: 'done' }])
  })

  test('records edited_then_approved after an edit', async () => {
    const { gate, records, send } = setup()
    const result = gate.request(proposal(), async () => {})
    send('p1', { type: 'startEdit' })
    send('p1', { type: 'applyEdits', values: { message: 'Hi Marie, warmly' } })
    send('p1', { type: 'approve', version: 2 })
    await result
    expect(records[0]?.outcome).toBe('edited_then_approved')
  })

  test('runs the action on the approved, edited version rather than the original', async () => {
    const { gate, send } = setup()
    const seen: ActionProposal[] = []
    const result = gate.request(proposal(), async (approved) => {
      seen.push(approved)
    })
    send('p1', { type: 'startEdit' })
    send('p1', { type: 'applyEdits', values: { to: 'legal@acme.com' } })
    send('p1', { type: 'approve', version: 2 })
    await result
    expect(seen).toHaveLength(1)
    expect(seen[0]?.version).toBe(2)
    expect(seen[0]?.fields.find((f) => f.key === 'to')?.value).toBe('legal@acme.com')
  })

  test('ignores an approve for a stale version', async () => {
    const { gate, states, send } = setup()
    const execute = vi.fn(async () => {})
    const result = gate.request(proposal(), execute)
    send('p1', { type: 'startEdit' })
    send('p1', { type: 'applyEdits', values: { message: 'changed' } })
    send('p1', { type: 'approve', version: 1 })
    expect(execute).not.toHaveBeenCalled()
    expect(states.at(-1)?.phase).toBe('proposed')
    send('p1', { type: 'deny' })
    await result
  })

  test('runs the action only once on a double approve', async () => {
    const { gate, send } = setup()
    const run = deferred()
    const execute = vi.fn(() => run.promise)
    const result = gate.request(proposal(), execute)
    send('p1', { type: 'approve', version: 1 })
    send('p1', { type: 'approve', version: 1 })
    run.resolve()
    await result
    expect(execute).toHaveBeenCalledTimes(1)
  })

  test('reports a failed action and logs the cause', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { gate, records, send } = setup()
    const result = gate.request(proposal(), async () => {
      throw new Error('smtp down')
    })
    send('p1', { type: 'approve', version: 1 })
    expect(await result).toBe('failed')
    expect(records[0]).toMatchObject({ outcome: 'approved', result: 'failed' })
    expect(error).toHaveBeenCalled()
  })

  test('cannot be denied while the action is working', async () => {
    const { gate, send } = setup()
    const run = deferred()
    const result = gate.request(proposal(), () => run.promise)
    send('p1', { type: 'approve', version: 1 })
    expect(gate.isWorking()).toBe(true)
    send('p1', { type: 'deny' })
    run.resolve()
    expect(await result).toBe('done')
    expect(gate.isWorking()).toBe(false)
  })
})

describe('arming delay', () => {
  function armedGate() {
    const clock = { t: 1000 }
    const gate = createApprovalGate({
      publish: () => {},
      record: () => {},
      now: () => clock.t,
      armMs: 400,
    })
    return { gate, clock }
  }

  test('ignores an approve that arrives right after a proposal appears', async () => {
    const { gate, clock } = armedGate()
    const execute = vi.fn(async () => {})
    const result = gate.request(proposal(), execute)
    gate.handle({ id: 'p1', event: { type: 'approve', version: 1 } })
    expect(execute).not.toHaveBeenCalled()
    clock.t = 1400
    gate.handle({ id: 'p1', event: { type: 'approve', version: 1 } })
    expect(await result).toBe('done')
    expect(execute).toHaveBeenCalledTimes(1)
  })

  test('a queued proposal cannot be approved by a click meant for the one before it', async () => {
    const { gate, clock } = armedGate()
    const first = gate.request(proposal('p1'), async () => {})
    const execute = vi.fn(async () => {})
    const second = gate.request(proposal('p2'), execute)
    clock.t = 1500
    gate.handle({ id: 'p1', event: { type: 'approve', version: 1 } })
    await first
    clock.t = 1600
    gate.handle({ id: 'p2', event: { type: 'approve', version: 1 } })
    expect(execute).not.toHaveBeenCalled()
    clock.t = 1900
    gate.handle({ id: 'p2', event: { type: 'approve', version: 1 } })
    expect(await second).toBe('done')
  })

  test('denying is never delayed', async () => {
    const { gate } = armedGate()
    const result = gate.request(proposal(), async () => {})
    gate.handle({ id: 'p1', event: { type: 'deny' } })
    expect(await result).toBe('denied')
  })
})

describe('denying', () => {
  test('never runs the action and records a denial without a result', async () => {
    const { gate, records, send } = setup()
    const execute = vi.fn(async () => {})
    const result = gate.request(proposal(), execute)
    send('p1', { type: 'deny' })
    expect(await result).toBe('denied')
    expect(execute).not.toHaveBeenCalled()
    expect(records).toEqual([{ type: 'approval', id: 'p1', kind: 'send', outcome: 'denied' }])
  })
})

describe('queueing and validation', () => {
  test('shows a second proposal only after the first is finished', async () => {
    const { gate, states, send } = setup()
    const first = gate.request(proposal('p1'), async () => {})
    const second = gate.request(proposal('p2'), async () => {})
    expect(states.map((s) => s.proposal.id)).toEqual(['p1'])
    expect(gate.currentProposal()?.id).toBe('p1')
    send('p1', { type: 'deny' })
    await first
    await vi.waitFor(() => expect(gate.currentProposal()?.id).toBe('p2'))
    send('p2', { type: 'deny' })
    expect(await second).toBe('denied')
  })

  test('ignores events for another id and invalid payloads without throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { gate, states, send } = setup()
    const result = gate.request(proposal(), async () => {})
    const before = states.length
    send('other', { type: 'deny' })
    gate.handle('garbage')
    gate.handle({ id: 'p1', event: { type: 'finished', ok: true } })
    expect(states.length).toBe(before)
    expect(error).toHaveBeenCalled()
    send('p1', { type: 'deny' })
    await result
  })

  test('exposes the state on screen so a reloaded card can be resent', async () => {
    const { gate, send } = setup()
    expect(gate.currentState()).toBeUndefined()
    const result = gate.request(proposal(), async () => {})
    send('p1', { type: 'startEdit' })
    expect(gate.currentState()?.phase).toBe('editing')
    send('p1', { type: 'deny' })
    await result
    expect(gate.currentState()).toBeUndefined()
  })

  test('reports pending until the proposal is terminal', async () => {
    const { gate, send } = setup()
    expect(gate.hasPending()).toBe(false)
    const result = gate.request(proposal(), async () => {})
    expect(gate.hasPending()).toBe(true)
    send('p1', { type: 'deny' })
    await result
    expect(gate.hasPending()).toBe(false)
  })

  test('audit entries carry only type, id, kind, outcome and result', async () => {
    const { gate, records, send } = setup()
    const result = gate.request(proposal(), async () => {})
    send('p1', { type: 'approve', version: 1 })
    await result
    expect(Object.keys(records[0] ?? {}).sort()).toEqual(['id', 'kind', 'outcome', 'result', 'type'])
  })

  test('a request whose turn is already over is denied and never shown', async () => {
    const { gate, states } = setup()
    const controller = new AbortController()
    controller.abort()
    await expect(gate.request(proposal('late'), async () => {}, controller.signal)).resolves.toBe('denied')
    expect(states).toEqual([])
    expect(gate.hasPending()).toBe(false)
  })

  test('a queued request whose turn ends while it waits is dropped: it is denied and never shown', async () => {
    const { gate, states, send } = setup()
    const first = gate.request(proposal('p1'), async () => {})
    const controller = new AbortController()
    const run = vi.fn(async () => {})
    const second = gate.request(proposal('p2'), run, controller.signal)
    controller.abort()
    await expect(second).resolves.toBe('denied')
    send('p1', { type: 'deny' })
    await first
    expect(states.map((s) => s.proposal.id)).not.toContain('p2')
    expect(run).not.toHaveBeenCalled()
    expect(gate.hasPending()).toBe(false)
  })

  test('a queued request that is still wanted is shown when its turn comes', async () => {
    const { gate, states, send } = setup()
    const first = gate.request(proposal('p1'), async () => {})
    void gate.request(proposal('p2'), async () => {}, new AbortController().signal)
    send('p1', { type: 'deny' })
    await first
    expect(states.map((s) => s.proposal.id)).toContain('p2')
  })
})
