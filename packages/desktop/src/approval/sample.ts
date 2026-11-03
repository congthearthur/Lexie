import type { ActionProposal } from '@ultron/core'

/** Development-only proposal used to preview the approval card before connectors exist. */
export function createSampleProposal(id: string): ActionProposal {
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
      { key: 'subject', label: 'Subject', value: 'Re: Contract renewal', editable: 'text' },
      {
        key: 'message',
        label: 'Message',
        value: "Hi Marie, happy to confirm the new terms. I'll send the signed copy by Friday.",
        editable: 'multiline',
      },
    ],
  }
}
