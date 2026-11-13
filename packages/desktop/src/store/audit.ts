import type { ActionKind } from '@ultron/core'

export interface AskAuditEntry {
  readonly type: 'ask'
  readonly id: string
  readonly modelId: string
  readonly outcome: 'done' | 'refused' | 'error' | 'cancelled' | 'blocked'
  readonly costUsd?: number
  readonly errorKind?: string
  /** Whether a screenshot was attached. The image itself is never logged. */
  readonly usedScreen?: boolean
  /** Whether the screen went to the model as read text or as a picture. */
  readonly screenSource?: 'text' | 'image'
  /** Set when the model call only rewrote a draft (Revise) or was a later round of a tool request, so "what I did today" does not call it a question. */
  readonly purpose?: 'revise' | 'tool'
}

export interface ApprovalAuditEntry {
  readonly type: 'approval'
  readonly id: string
  readonly kind: ActionKind
  readonly outcome: 'approved' | 'edited_then_approved' | 'denied'
  readonly result?: 'done' | 'failed'
}

export interface AwarenessAuditEntry {
  readonly type: 'awareness'
  readonly id: string
  readonly modelId: string
  readonly outcome: 'suggested' | 'none' | 'error'
  readonly kind?: 'reply' | 'summary' | 'explain'
  readonly costUsd?: number
}

/** One tool call: which tool, what kind of action, how it ended. Never the arguments or the result. */
export interface ToolAuditEntry {
  readonly type: 'tool'
  readonly id: string
  readonly connector: string
  readonly tool: string
  readonly kind: ActionKind
  readonly outcome: 'ran' | 'approved' | 'denied' | 'failed' | 'refused'
  /** The id of the approval line for the same call. */
  readonly proposalId?: string
}

/** A reminder idea from the calendar: only the rule and the kind of event, never a title or a time. */
export interface CalendarSuggestionAuditEntry {
  readonly type: 'calsuggest'
  readonly id: string
  readonly rule: 'halfway' | 'day_before' | 'follow_up'
  readonly kind: 'exam' | 'health' | 'interview' | 'travel' | 'deadline' | 'other'
  readonly outcome: 'shown' | 'accepted' | 'not_now' | 'expired'
}

/** Mail work that used the model: counts per level and the cost, never a sender, subject, body or reason. */
export interface MailAuditEntry {
  readonly type: 'mailsort'
  readonly id: string
  readonly outcome: 'sorted' | 'read' | 'draft' | 'asked' | 'error'
  readonly counts?: { readonly priority: number; readonly important: number; readonly not_urgent: number; readonly spam: number; readonly failed: number }
  readonly costUsd?: number
}

/** One thing a rule noticed or did: the rule, the kind of trigger and how it ended. Never a title, a path or any text. */
export interface AutomationAuditEntry {
  readonly type: 'automation'
  readonly id: string
  readonly ruleId: string
  /** `<connector>.<trigger>`, e.g. files.folder_size_over. */
  readonly trigger: string
  readonly outcome: 'noticed' | 'done' | 'skipped' | 'failed'
  readonly costUsd?: number
}

export type AuditEntry = AskAuditEntry | ApprovalAuditEntry | AwarenessAuditEntry | ToolAuditEntry | CalendarSuggestionAuditEntry | MailAuditEntry | AutomationAuditEntry

function approvalRecord(entry: ApprovalAuditEntry) {
  return {
    type: entry.type,
    id: entry.id,
    kind: entry.kind,
    outcome: entry.outcome,
    ...(entry.result === undefined ? {} : { result: entry.result }),
  }
}

function awarenessRecord(entry: AwarenessAuditEntry) {
  return {
    type: entry.type,
    id: entry.id,
    modelId: entry.modelId,
    outcome: entry.outcome,
    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
    ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
  }
}

function toolRecord(entry: ToolAuditEntry) {
  return {
    type: entry.type,
    id: entry.id,
    connector: entry.connector,
    tool: entry.tool,
    kind: entry.kind,
    outcome: entry.outcome,
    ...(entry.proposalId === undefined ? {} : { proposalId: entry.proposalId }),
  }
}

function calendarSuggestionRecord(entry: CalendarSuggestionAuditEntry) {
  return { type: entry.type, id: entry.id, rule: entry.rule, kind: entry.kind, outcome: entry.outcome }
}

function mailRecord(entry: MailAuditEntry) {
  const { counts } = entry
  return {
    type: entry.type,
    id: entry.id,
    outcome: entry.outcome,
    ...(counts === undefined ? {} : { counts: { priority: counts.priority, important: counts.important, not_urgent: counts.not_urgent, spam: counts.spam, failed: counts.failed } }),
    ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
  }
}

function automationRecord(entry: AutomationAuditEntry) {
  return {
    type: entry.type,
    id: entry.id,
    ruleId: entry.ruleId,
    trigger: entry.trigger,
    outcome: entry.outcome,
    ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
  }
}

function askRecord(entry: AskAuditEntry) {
  return {
    type: entry.type,
    id: entry.id,
    modelId: entry.modelId,
    outcome: entry.outcome,
    ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
    ...(entry.errorKind === undefined ? {} : { errorKind: entry.errorKind }),
    ...(entry.usedScreen === undefined ? {} : { usedScreen: entry.usedScreen }),
    ...(entry.screenSource === undefined ? {} : { screenSource: entry.screenSource }),
    ...(entry.purpose === undefined ? {} : { purpose: entry.purpose }),
  }
}

/**
 * One JSON line per event. Entries are whitelisted field-by-field so the
 * question text or the answer can never leak into the log by accident.
 */
export function formatAuditLine(entry: AuditEntry, now: Date): string {
  const body =
    entry.type === 'approval'
      ? approvalRecord(entry)
      : entry.type === 'awareness'
        ? awarenessRecord(entry)
        : entry.type === 'tool'
          ? toolRecord(entry)
          : entry.type === 'calsuggest'
            ? calendarSuggestionRecord(entry)
            : entry.type === 'mailsort'
              ? mailRecord(entry)
              : entry.type === 'automation'
                ? automationRecord(entry)
                : askRecord(entry)
  return `${JSON.stringify({ ts: now.toISOString(), ...body })}\n`
}
