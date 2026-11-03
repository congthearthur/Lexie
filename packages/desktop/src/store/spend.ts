export type SpendLedger = Readonly<Record<string, number>>

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7)
}

export function spentInMonth(ledger: SpendLedger, month: string): number {
  return ledger[month] ?? 0
}

export function addSpend(ledger: SpendLedger, month: string, usd: number): SpendLedger {
  if (!Number.isFinite(usd) || usd < 0) return ledger
  return { ...ledger, [month]: spentInMonth(ledger, month) + usd }
}

export function isOverMonthlyCap(ledger: SpendLedger, month: string, capUsd: number): boolean {
  return spentInMonth(ledger, month) >= capUsd
}

export function parseLedger(raw: unknown): SpendLedger {
  if (typeof raw !== 'object' || raw === null) return {}
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, number] =>
      MONTH_PATTERN.test(entry[0]) &&
      typeof entry[1] === 'number' &&
      Number.isFinite(entry[1]) &&
      entry[1] >= 0,
  )
  return Object.fromEntries(entries)
}
