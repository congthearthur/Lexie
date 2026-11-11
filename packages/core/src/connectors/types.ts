import type { ActionProposal } from '../policy/approval'
import type { ActionKind, DataClass } from '../policy'
import type { JsonSchemaObject } from '../models/types'

export type InputSchema = JsonSchemaObject

/** What a tool needs to know about "now" so dates are never guessed by the model. */
export interface ToolContext {
  readonly now: Date
  readonly timeZone: string
}

export interface ToolResult {
  readonly ok: boolean
  /** Plain text handed back to the model. Lives in memory for the turn only. */
  readonly text: string
  /** A short plain note about what this result referred to (ids, titles, times), for the next turn. In memory only; never audited. */
  readonly remember?: string
}

/**
 * A refusal the model can act on (an unknown list, a bad date). Its message is handed to the model,
 * so it must name keys or choices and never repeat user content. Any other error is hidden.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

/** The part of a proposal the tool decides; the gate fills in id, version, kind and data class. */
export type ProposalDraft = Omit<ActionProposal, 'id' | 'version' | 'kind' | 'dataClass'>

interface ToolBase {
  /** Letters, digits, underscore, hyphen. The model sees `${connector.id}_${name}`. */
  readonly name: string
  readonly description: string
  readonly dataClass: DataClass
  readonly input: InputSchema
}

/** Reads and drafts: run at once, never gated. */
export interface ImmediateTool extends ToolBase {
  readonly kind: 'read' | 'draft'
  run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult>
}

/** Writes, sends, deletes and payments: describe a card first, execute only the approved values. */
export interface GatedTool extends ToolBase {
  readonly kind: 'write' | 'send' | 'delete' | 'pay'
  propose(input: Record<string, unknown>, context: ToolContext): Promise<ProposalDraft> | ProposalDraft
  /** Receives the field values as approved (possibly edited), keyed by field key. */
  commit(
    approved: Readonly<Record<string, string>>,
    context: ToolContext,
    /** The validated input the model gave, for facts the card does not carry (such as an id). */
    input: Readonly<Record<string, unknown>>,
  ): Promise<ToolResult>
}

export type Tool = ImmediateTool | GatedTool

/** One thing a trigger noticed. `key` stays the same for the same item across checks, so it is handled once. */
export interface TriggerHit {
  readonly key: string
  readonly title: string
  readonly detail: string
  /** Plain strings a rule's steps can use as `{{data.<name>}}`. */
  readonly data: Readonly<Record<string, string>>
}

/** Something a connector can notice. Checks are local and read-only: they never change anything. */
export interface Trigger {
  /** Letters, digits, underscore, hyphen. */
  readonly name: string
  readonly description: string
  /** The parameters a rule gives it (only string, number and boolean fields). */
  readonly input: InputSchema
  check(params: Record<string, unknown>, context: ToolContext): Promise<readonly TriggerHit[]>
}

export interface Connector {
  readonly id: string
  readonly name: string
  readonly tools: readonly Tool[]
  readonly triggers?: readonly Trigger[]
}

export const ACTION_KINDS: readonly ActionKind[] = ['read', 'draft', 'write', 'send', 'delete', 'pay']
