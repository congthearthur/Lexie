import { ToolError } from '@ultron/core'

export interface Account {
  readonly name: string
  readonly source: string
  readonly isDefault: boolean
}

export interface Labelled<T extends Account> {
  readonly label: string
  readonly item: T
}

/**
 * Items that share a name (the same name in iCloud and Exchange) are shown as "Name (Account)". Items that
 * still share a label (two Google accounts) are numbered, so every label is unique and a chosen label can
 * only ever mean one item.
 */
export function labelByAccount<T extends Account>(items: readonly T[]): readonly Labelled<T>[] {
  const nameCounts = new Map<string, number>()
  for (const item of items) nameCounts.set(item.name.toLowerCase(), (nameCounts.get(item.name.toLowerCase()) ?? 0) + 1)
  const labels = items.map((item) => ((nameCounts.get(item.name.toLowerCase()) ?? 0) > 1 ? `${item.name} (${item.source || 'other'})` : item.name))
  const labelCounts = new Map<string, number>()
  for (const label of labels) labelCounts.set(label.toLowerCase(), (labelCounts.get(label.toLowerCase()) ?? 0) + 1)
  const seen = new Map<string, number>()
  return items.map((item, index) => {
    const label = labels[index] ?? item.name
    if ((labelCounts.get(label.toLowerCase()) ?? 0) <= 1) return { item, label }
    const number = (seen.get(label.toLowerCase()) ?? 0) + 1
    seen.set(label.toLowerCase(), number)
    return { item, label: `${label} #${number}` }
  })
}

/**
 * The entry the model asked for (by full label, or by a plain name that fits exactly one), or the default
 * one when it asked for none. `eligible` limits the default and says which entries may be chosen at all.
 */
export function pickLabelled<T extends Account>(
  entries: readonly Labelled<T>[],
  wanted: unknown,
  noun: string,
  eligible: (item: T) => boolean = () => true,
): Labelled<T> {
  if (typeof wanted === 'string' && wanted !== '') {
    const key = wanted.toLowerCase()
    const exact = entries.find((entry) => entry.label.toLowerCase() === key)
    const byName = entries.filter((entry) => entry.item.name.toLowerCase() === key)
    const found = exact ?? (byName.length === 1 ? byName[0] : undefined)
    if (found) {
      if (!eligible(found.item)) throw new ToolError(`That ${noun} cannot be changed.`)
      return found
    }
    if (byName.length > 1) throw new ToolError(`More than one ${noun} has that name. Say which: ${byName.map((entry) => entry.label).join(', ')}.`)
    throw new ToolError(`There is no ${noun} with that name. The ${noun}s are: ${entries.map((entry) => entry.label).join(', ')}.`)
  }
  const choices = entries.filter((entry) => eligible(entry.item))
  const fallback = choices.find((entry) => entry.item.isDefault) ?? choices[0]
  if (!fallback) throw new ToolError(`There are no ${noun}s.`)
  return fallback
}
