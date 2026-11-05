import type { ConnectorRegistry, FoundTool } from '../connectors/registry'
import { validateInput } from '../connectors/schema'
import { ToolError, type GatedTool, type ImmediateTool, type ToolContext, type ToolResult } from '../connectors/types'
import type {
  ChatMessage,
  ContentPart,
  Effort,
  ModelProvider,
  ToolResultPart,
  ToolUsePart,
  Usage,
} from '../models/types'
import { requiresApproval, type ActionKind, type ApprovalOverrides } from '../policy'
import type { ActionProposal } from '../policy/approval'

export const MAX_AGENT_ROUNDS = 4

const ERROR_MESSAGE = 'I could not finish that. Please try again.'
const CANCELLED_NOTE = 'The user stopped the request.'
const DENIED_NOTE = 'The user said not now. Nothing was done.'
const FAILED_NOTE = 'It did not work.'

export type ToolStatus = 'proposed' | 'running' | 'done' | 'denied' | 'failed' | 'refused'

/** Carries no argument and no result content: only names and outcomes. */
export type AgentEvent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool'; readonly name: string; readonly status: ToolStatus }
  | { readonly type: 'round'; readonly usage: Usage; readonly round: number }
  | {
      readonly type: 'end'
      readonly reason: 'done' | 'rounds' | 'cancelled' | 'refusal' | 'error'
      readonly message?: string
    }

export interface AgentToolAudit {
  readonly connector: string
  readonly tool: string
  readonly kind: ActionKind
  readonly outcome: 'ran' | 'approved' | 'denied' | 'failed' | 'refused'
  readonly proposalId?: string
}

export interface AgentTurnDeps {
  readonly provider: ModelProvider
  readonly modelId: string
  readonly system: string
  readonly history: readonly ChatMessage[]
  readonly registry: ConnectorRegistry
  readonly ctx: ToolContext
  readonly maxTokens: number
  readonly effort?: Effort
  /** Called with a successful tool's note, so a later turn can refer to what it showed. Never part of events or audit. */
  remember?(note: string): void
  requestApproval(
    proposal: ActionProposal,
    execute: (approved: ActionProposal) => Promise<void>,
    /** The turn's signal: a card still waiting when the turn ends must be dropped, never shown. */
    signal: AbortSignal,
  ): Promise<'done' | 'failed' | 'denied'>
  cancelPending(): void
  newId(): string
  emit(event: AgentEvent): void
  audit(entry: AgentToolAudit): void
  readonly signal: AbortSignal
  readonly approvalOverrides?: ApprovalOverrides
}

interface Outcome {
  readonly status: ToolStatus
  readonly audit: AgentToolAudit['outcome']
  readonly text: string
  readonly isError: boolean
  readonly proposalId?: string
  readonly remember?: string
}

const failureOutcome = (error: unknown, proposalId?: string): Outcome =>
  error instanceof ToolError
    ? { ...refused(error.message), ...(proposalId ? { proposalId } : {}) }
    : { status: 'failed', audit: 'failed', text: FAILED_NOTE, isError: true, ...(proposalId ? { proposalId } : {}) }

const refused = (reason: string): Outcome => ({ status: 'refused', audit: 'refused', text: reason, isError: true })

function fromResult(result: ToolResult, success: Outcome['audit']): Outcome {
  return result.ok
    ? { status: 'done', audit: success, text: result.text, isError: false, ...(result.remember ? { remember: result.remember } : {}) }
    : { status: 'failed', audit: 'failed', text: result.text || FAILED_NOTE, isError: true }
}

async function runImmediate(tool: ImmediateTool, input: Record<string, unknown>, ctx: ToolContext): Promise<Outcome> {
  try {
    return fromResult(await tool.run(input, ctx), 'ran')
  } catch (error) {
    return failureOutcome(error)
  }
}

const valuesOf = (proposal: ActionProposal): Record<string, string> =>
  Object.fromEntries(proposal.fields.map((field) => [field.key, field.value]))

async function runGated(
  tool: GatedTool,
  input: Record<string, unknown>,
  deps: AgentTurnDeps,
  onStatus: (status: ToolStatus) => void,
): Promise<Outcome> {
  let proposal: ActionProposal
  try {
    const draft = await tool.propose(input, deps.ctx)
    proposal = { ...draft, id: deps.newId(), version: 1, kind: tool.kind, dataClass: tool.dataClass }
  } catch (error) {
    return failureOutcome(error)
  }

  // the turn may have ended while the tool was preparing the card (a slow helper, a permission prompt)
  if (deps.signal.aborted) {
    return { status: 'denied', audit: 'denied', text: CANCELLED_NOTE, isError: true, proposalId: proposal.id }
  }

  let committed: Outcome | undefined
  const execute = async (approved: ActionProposal): Promise<void> => {
    onStatus('running')
    try {
      committed = { ...fromResult(await tool.commit(valuesOf(approved), deps.ctx, input), 'approved'), proposalId: proposal.id }
    } catch (error) {
      committed = failureOutcome(error, proposal.id)
    }
    if (committed.isError) throw new Error('commit failed')
  }

  if (!requiresApproval(tool.kind, deps.approvalOverrides)) {
    await execute(proposal).catch(() => undefined)
    return committed ?? { status: 'failed', audit: 'failed', text: FAILED_NOTE, isError: true }
  }

  onStatus('proposed')
  let verdict: 'done' | 'failed' | 'denied'
  try {
    verdict = await deps.requestApproval(proposal, execute, deps.signal)
  } catch {
    verdict = 'failed'
  }
  if (verdict === 'denied') {
    return { status: 'denied', audit: 'denied', text: DENIED_NOTE, isError: true, proposalId: proposal.id }
  }
  return committed ?? { status: 'failed', audit: 'failed', text: FAILED_NOTE, isError: true, proposalId: proposal.id }
}

async function runOne(use: ToolUsePart, deps: AgentTurnDeps): Promise<ToolResultPart> {
  const found: FoundTool | undefined = deps.registry.find(use.name)
  let outcome: Outcome
  const emitStatus = (status: ToolStatus) => deps.emit({ type: 'tool', name: use.name, status })

  if (!found) {
    outcome = refused('There is no such tool.')
  } else {
    const checked = validateInput(found.tool.input, use.input)
    if (!checked.ok) {
      outcome = refused(checked.reason)
    } else if ('run' in found.tool) {
      emitStatus('running')
      outcome = await runImmediate(found.tool, checked.value, deps.ctx)
    } else {
      outcome = await runGated(found.tool, checked.value, deps, emitStatus)
    }
  }

  emitStatus(outcome.status)
  if (outcome.remember && !outcome.isError) deps.remember?.(outcome.remember)
  if (found) {
    deps.audit({
      connector: found.connector.id,
      tool: found.tool.name,
      kind: found.tool.kind,
      outcome: outcome.audit,
      ...(outcome.proposalId ? { proposalId: outcome.proposalId } : {}),
    })
  } else {
    deps.audit({ connector: 'unknown', tool: 'unknown', kind: 'read', outcome: 'refused' })
  }
  return { type: 'tool_result', toolUseId: use.id, content: outcome.text, ...(outcome.isError ? { isError: true } : {}) }
}

interface RoundResult {
  readonly text: string
  readonly uses: readonly ToolUsePart[]
  readonly stopReason: string
}

async function streamRound(deps: AgentTurnDeps, messages: readonly ChatMessage[], round: number): Promise<RoundResult> {
  let text = ''
  const uses: ToolUsePart[] = []
  let stopReason = 'other'
  const stream = deps.provider.stream({
    modelId: deps.modelId,
    system: deps.system,
    messages,
    maxTokens: deps.maxTokens,
    ...(deps.effort === undefined ? {} : { effort: deps.effort }),
    tools: deps.registry.definitions(),
    signal: deps.signal,
  })
  for await (const event of stream) {
    if (event.type === 'text') {
      text += event.text
      deps.emit({ type: 'text', text: event.text })
    } else if (event.type === 'tool_use') {
      uses.push({ type: 'tool_use', id: event.id, name: event.name, input: event.input })
    } else {
      stopReason = event.stopReason
      deps.emit({ type: 'round', usage: event.usage, round })
    }
  }
  return { text, uses, stopReason }
}

/** Runs one request: model rounds with tools until a round has no tool calls, the cap, or a stop. */
export async function runAgentTurn(deps: AgentTurnDeps): Promise<void> {
  const end = (reason: 'done' | 'rounds' | 'cancelled' | 'refusal' | 'error', message?: string) =>
    deps.emit({ type: 'end', reason, ...(message ? { message } : {}) })
  const onAbort = () => deps.cancelPending()
  deps.signal.addEventListener('abort', onAbort)

  try {
    let messages: readonly ChatMessage[] = deps.history
    for (let round = 1; round <= MAX_AGENT_ROUNDS; round += 1) {
      if (deps.signal.aborted) return end('cancelled')
      const result = await streamRound(deps, messages, round)
      if (deps.signal.aborted) return end('cancelled')
      if (result.stopReason === 'refusal') return end('refusal')
      if (result.uses.length === 0) return end('done')

      const results: ToolResultPart[] = []
      for (const use of result.uses) {
        results.push(await runOne(use, deps))
        if (deps.signal.aborted) return end('cancelled', CANCELLED_NOTE)
      }
      if (round === MAX_AGENT_ROUNDS) return end('rounds')

      const assistant: ContentPart[] = [...(result.text ? [{ type: 'text' as const, text: result.text }] : []), ...result.uses]
      messages = [...messages, { role: 'assistant', content: assistant }, { role: 'user', content: results }]
    }
  } catch {
    end(deps.signal.aborted ? 'cancelled' : 'error', deps.signal.aborted ? undefined : ERROR_MESSAGE)
  } finally {
    deps.signal.removeEventListener('abort', onAbort)
  }
}
