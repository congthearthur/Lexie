import type { AskMessage } from './ask/controller'

export const CHANNELS = {
  askStart: 'ask:start',
  askCancel: 'ask:cancel',
  askEvent: 'ask:event',
  overlayEscape: 'overlay:escape',
  overlayResize: 'overlay:resize',
} as const

/** What the preload script exposes to the overlay renderer as `window.ultron`. */
export interface UltronBridge {
  readonly ask: (id: string, text: string) => void
  readonly cancelAsk: () => void
  readonly onAskEvent: (listener: (message: AskMessage) => void) => () => void
  readonly overlayEscape: () => void
  readonly overlayResize: (height: number) => void
}
