import type { Surface } from './view'

export interface SurfaceState {
  readonly surface: Surface
  /** A pinned panel stays open when the user clicks elsewhere. */
  readonly pinned: boolean
}

export type SurfaceEvent =
  | { readonly type: 'hoverStart' }
  | { readonly type: 'hoverEnd' }
  /** The pointer stayed on him after the peek woke him: the panel opens. */
  | { readonly type: 'hoverOpen' }
  /** The pointer has left the open panel (after being on it). */
  | { readonly type: 'pointerLeft' }
  | { readonly type: 'click' }
  | { readonly type: 'hotkey' }
  /** The app asks for the panel (for example a message sent from the Watchers page): it opens and never closes. */
  | { readonly type: 'open' }
  | { readonly type: 'escape' }
  | { readonly type: 'blur' }
  | { readonly type: 'togglePin' }

export const INITIAL_SURFACE: SurfaceState = { surface: 'rest', pinned: false }

const OPEN: SurfaceState = { surface: 'open', pinned: false }

/**
 * How far the notch has grown. Returns the same object when nothing changes.
 * `visible` is whether the notch is on screen at all. With awareness off he still is (asleep), so it is only false
 * before the first view; only the hotkey may open it then.
 */
export function reduceSurface(state: SurfaceState, event: SurfaceEvent, context: { readonly visible: boolean }): SurfaceState {
  const isOpen = state.surface === 'open'
  switch (event.type) {
    case 'hoverStart':
      return state.surface === 'rest' && context.visible ? { surface: 'peek', pinned: false } : state
    case 'hoverEnd':
      return state.surface === 'peek' ? INITIAL_SURFACE : state
    case 'hoverOpen':
      return state.surface === 'peek' ? OPEN : state
    case 'pointerLeft':
      return isOpen && !state.pinned ? INITIAL_SURFACE : state
    case 'click':
      if (isOpen) return INITIAL_SURFACE
      return context.visible ? OPEN : state
    case 'hotkey':
      return isOpen ? INITIAL_SURFACE : OPEN
    case 'open':
      return isOpen ? state : OPEN
    case 'escape':
      return isOpen ? INITIAL_SURFACE : state
    case 'blur':
      return isOpen && !state.pinned ? INITIAL_SURFACE : state
    case 'togglePin':
      return isOpen ? { surface: 'open', pinned: !state.pinned } : state
  }
}
