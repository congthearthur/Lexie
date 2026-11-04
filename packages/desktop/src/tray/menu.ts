export const PREVIEW_MENU_LABEL = 'Preview approval (dev)  ⌘⌥⇧A'
export const PREVIEW_SUGGESTION_LABEL = 'Preview suggestion (dev)  ⌘⌥⇧S'

export interface MenuActions {
  readonly quickAsk: () => void
  readonly openUltron: () => void
  readonly previewApproval: () => void
  readonly previewSuggestion: () => void
}

export interface MenuEntry {
  readonly label?: string
  readonly type?: 'separator'
  readonly role?: 'quit'
  readonly click?: () => void
}

export interface MenuOptions {
  /** Unpackaged builds also get the approval preview. */
  readonly isDev: boolean
  /** The tray needs its own Quit; the Dock menu already has one. */
  readonly includeQuit: boolean
}

/**
 * The menu shared by the menu-bar icon and the Dock icon. The menu bar can hide an icon behind
 * the notch on a full bar, so the Dock menu is the way in that can never be hidden.
 */
export function buildMenuEntries(actions: MenuActions, options: MenuOptions): readonly MenuEntry[] {
  return [
    { label: 'Quick ask', click: actions.quickAsk },
    { label: 'Open Ultron', click: actions.openUltron },
    ...(options.isDev
      ? [
          { label: PREVIEW_MENU_LABEL, click: actions.previewApproval },
          { label: PREVIEW_SUGGESTION_LABEL, click: actions.previewSuggestion },
        ]
      : []),
    ...(options.includeQuit ? [{ type: 'separator' as const }, { label: 'Quit', role: 'quit' as const }] : []),
  ]
}
