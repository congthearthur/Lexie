export interface OverlayState {
  readonly visible: boolean
  readonly pinned: boolean
}

export type OverlayEvent =
  | { readonly type: 'toggle' }
  | { readonly type: 'blur' }
  | { readonly type: 'escape' }
  | { readonly type: 'togglePin' }

export const initialOverlayState: OverlayState = { visible: false, pinned: false }

export function reduceOverlay(
  state: OverlayState,
  event: OverlayEvent,
): OverlayState {
  switch (event.type) {
    case 'toggle':
      return { ...state, visible: !state.visible }
    case 'blur':
      return state.pinned ? { ...state } : { ...state, visible: false }
    case 'escape':
      return { ...state, visible: false }
    case 'togglePin':
      return { ...state, pinned: !state.pinned }
  }
}
