/** `asleep` is awareness off: the bar stays and he sleeps. `hidden` is only the page's state before it has been told anything. */
export type NotchMode = 'hidden' | 'asleep' | 'ember' | 'paused' | 'pill'
/** How far the notch has grown: its resting shape, a hover peek, or the open panel. */
export type Surface = 'rest' | 'peek' | 'open'
export type Expression = 'idle' | 'thinking' | 'happy' | 'annoyed' | 'angry' | 'sleepy'

/** The part of the notch window that is over the camera cutout, in window-local points. */
export interface Cutout {
  readonly left: number
  readonly width: number
  readonly height: number
}

/** Everything the notch page is told. Never any suggestion text or screen content. */
export interface NotchView {
  readonly mode: NotchMode
  readonly count: number
  /** 'auto' = the page runs its personality cycle; anything else is driven by a real state. */
  readonly expression: Expression | 'auto'
  /** Where nothing may be drawn (no pixels there); null on displays without a notch. */
  readonly cutout: Cutout | null
  readonly surface: Surface
  /** At rest he is calm (a fixed neutral face, only blinking): nothing is being read yet, or he is paused. */
  readonly calm: boolean
  /** Which sides flare into the top edge of the screen with the inward curve. */
  readonly shoulders: { readonly left: boolean; readonly right: boolean }
  readonly pinned: boolean
  /** The newest waiting suggestion's title, only while peeking. The one piece of suggestion text sent before the panel opens. */
  readonly peekText: string | null
  /** Goes up each time the hotkey opens the panel, so the page puts the cursor in the Message box. */
  readonly focusInput: number
}
