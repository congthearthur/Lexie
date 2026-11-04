export type NotchMode = 'hidden' | 'ember' | 'paused' | 'pill'
export type Expression = 'idle' | 'thinking' | 'happy' | 'annoyed' | 'angry'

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
}
