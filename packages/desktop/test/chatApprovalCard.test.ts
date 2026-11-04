import { reduceApproval, startApproval, type ActionProposal, type ApprovalState } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { approvalCardFromState } from '../src/chat/approvalCard'
import { createSampleProposal } from '../src/approval/sample'

const proposal: ActionProposal = createSampleProposal('p1')
const proposed: ApprovalState = startApproval(proposal)
const step = (state: ApprovalState, ...events: Parameters<typeof reduceApproval>[1][]): ApprovalState =>
  events.reduce((current, event) => reduceApproval(current, event), state)

describe('approvalCardFromState', () => {
  test('a proposed send is a review card with Send it, Edit and Not now, and a careful mood', () => {
    const card = approvalCardFromState(proposed)
    expect(card).toMatchObject({
      proposalId: 'p1',
      version: 1,
      phase: 'proposed',
      mode: 'review',
      title: 'May I send this for you?',
      primaryLabel: 'Send it',
      canEdit: true,
      canDeny: true,
      mood: 'careful',
      failed: false,
    })
  })

  test('the fields are copied with their keys, labels and editable kinds', () => {
    const card = approvalCardFromState(proposed)
    expect(card.fields.map((f) => [f.key, f.label, f.editable])).toEqual([
      ['to', 'To', 'addresses'],
      ['subject', 'Subject', 'text'],
      ['message', 'Message', 'multiline'],
    ])
    expect(card.fields[0]?.value).toBe('marie@acme.com')
  })

  test('editing is an edit card whose primary button is Review', () => {
    expect(approvalCardFromState(step(proposed, { type: 'startEdit' }))).toMatchObject({
      mode: 'edit',
      eyebrow: 'Editing draft',
      primaryLabel: 'Review',
      canEdit: false,
    })
  })

  test('working is a status card with no buttons and a working mood', () => {
    const working = step(proposed, { type: 'approve', version: 1 }, { type: 'started' })
    expect(approvalCardFromState(working)).toMatchObject({ mode: 'status', primaryLabel: null, canEdit: false, canDeny: false, mood: 'working' })
  })

  test('done shows the done message, and failed is flagged', () => {
    const done = step(proposed, { type: 'approve', version: 1 }, { type: 'started' }, { type: 'finished', ok: true })
    expect(approvalCardFromState(done)).toMatchObject({ title: 'Email sent', mood: 'done', failed: false })
    const failed = step(proposed, { type: 'approve', version: 1 }, { type: 'started' }, { type: 'finished', ok: false })
    expect(approvalCardFromState(failed)).toMatchObject({ failed: true, mode: 'status' })
  })

  test('denied says nothing was done instead of repeating the question', () => {
    const denied = approvalCardFromState(step(proposed, { type: 'deny' }))
    expect(denied).toMatchObject({ mode: 'status', primaryLabel: null, title: 'Okay, I left it alone.' })
  })
})
