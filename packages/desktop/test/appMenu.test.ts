import { describe, expect, test, vi } from 'vitest'
import { buildMenuEntries, PREVIEW_MENU_LABEL, PREVIEW_SUGGESTION_LABEL } from '../src/tray/menu'

function setup(options: { isDev: boolean; includeQuit: boolean }) {
  const actions = { quickAsk: vi.fn(), openUltron: vi.fn(), previewApproval: vi.fn(), previewSuggestion: vi.fn() }
  return { actions, entries: buildMenuEntries(actions, options) }
}

const labels = (entries: ReturnType<typeof buildMenuEntries>) =>
  entries.map((entry) => entry.label ?? entry.type ?? entry.role)

describe('buildMenuEntries', () => {
  test('the tray menu has quick ask, open, a separator and quit', () => {
    const { entries } = setup({ isDev: false, includeQuit: true })
    expect(labels(entries)).toEqual(['Quick ask', 'Open Ultron', 'separator', 'Quit'])
  })

  test('the Dock menu leaves out quit and its separator, because the Dock already has Quit', () => {
    const { entries } = setup({ isDev: false, includeQuit: false })
    expect(labels(entries)).toEqual(['Quick ask', 'Open Ultron'])
  })

  test('development builds add the approval preview, packaged builds do not', () => {
    expect(labels(setup({ isDev: true, includeQuit: false }).entries)).toEqual([
      'Quick ask',
      'Open Ultron',
      PREVIEW_MENU_LABEL,
      PREVIEW_SUGGESTION_LABEL,
    ])
    const packaged = labels(setup({ isDev: false, includeQuit: true }).entries)
    expect(packaged).not.toContain(PREVIEW_MENU_LABEL)
    expect(packaged).not.toContain(PREVIEW_SUGGESTION_LABEL)
  })

  test('each entry runs the matching action', () => {
    const { entries, actions } = setup({ isDev: true, includeQuit: true })
    const byLabel = (label: string) => entries.find((entry) => entry.label === label)
    byLabel('Quick ask')?.click?.()
    byLabel('Open Ultron')?.click?.()
    byLabel(PREVIEW_MENU_LABEL)?.click?.()
    byLabel(PREVIEW_SUGGESTION_LABEL)?.click?.()
    expect(actions.previewSuggestion).toHaveBeenCalledTimes(1)
    expect(actions.quickAsk).toHaveBeenCalledTimes(1)
    expect(actions.openUltron).toHaveBeenCalledTimes(1)
    expect(actions.previewApproval).toHaveBeenCalledTimes(1)
  })

  test('quit uses the standard role instead of a custom handler', () => {
    const quit = setup({ isDev: false, includeQuit: true }).entries.at(-1)
    expect(quit).toEqual({ label: 'Quit', role: 'quit' })
  })

  test('labels are unique in every menu', () => {
    for (const isDev of [true, false]) {
      for (const includeQuit of [true, false]) {
        const all = labels(setup({ isDev, includeQuit }).entries).filter((l) => l !== 'separator')
        expect(new Set(all).size).toBe(all.length)
      }
    }
  })
})
