export interface AuditEntry {
  readonly type: 'ask'
  readonly id: string
  readonly modelId: string
  readonly outcome: 'done' | 'refused' | 'error' | 'cancelled' | 'blocked'
  readonly costUsd?: number
  readonly errorKind?: string
  /** Whether a screenshot was attached. The image itself is never logged. */
  readonly usedScreen?: boolean
}

/**
 * One JSON line per event. Entries are whitelisted field-by-field so the
 * question text or the answer can never leak into the log by accident.
 */
export function formatAuditLine(entry: AuditEntry, now: Date): string {
  const record = {
    ts: now.toISOString(),
    type: entry.type,
    id: entry.id,
    modelId: entry.modelId,
    outcome: entry.outcome,
    ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
    ...(entry.errorKind === undefined ? {} : { errorKind: entry.errorKind }),
    ...(entry.usedScreen === undefined ? {} : { usedScreen: entry.usedScreen }),
  }
  return `${JSON.stringify(record)}\n`
}
