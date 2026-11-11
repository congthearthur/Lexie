/** One tool call a rule's do step would make, with its input already filled from what was noticed. */
export interface ProposalRequest {
  readonly connector: string
  readonly tool: string
  readonly input: Readonly<Record<string, string | number | boolean>>
}

/** Writes, sends, deletes and payments are the kinds that always show a card. */
export const isGatedKind = (kind: string): boolean => ['write', 'send', 'delete', 'pay'].includes(kind)
