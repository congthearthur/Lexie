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

/** Items that share a name (the same name in iCloud and Exchange) are shown as "Name (Account)". */
export function labelByAccount<T extends Account>(items: readonly T[]): readonly Labelled<T>[] {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.name.toLowerCase(), (counts.get(item.name.toLowerCase()) ?? 0) + 1)
  return items.map((item) => ({
    item,
    label: (counts.get(item.name.toLowerCase()) ?? 0) > 1 ? `${item.name} (${item.source || 'other'})` : item.name,
  }))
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
