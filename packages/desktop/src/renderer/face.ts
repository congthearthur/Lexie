import { BotAvatar } from 'bot-avatars'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { PARTNER_LOOK, partnerState } from '../notch/partnerState'
import type { Expression } from '../notch/view'

export interface Face {
  drive(name: Expression | 'auto'): void
  /** Called with the pointer's offset from the face; the Partner does not follow it. */
  pointer(offset: { readonly dx: number; readonly dy: number } | null): void
  start(): void
  stop(): void
  isRunning(): boolean
  /** Follows a live change of the system's reduce-motion setting. */
  setReducedMotion(reduced: boolean): void
  /** The avatar's side in CSS pixels. */
  setSize(px: number): void
}

export interface FaceOptions {
  readonly reducedMotion: boolean
}

/** Lexie's face: the Partner avatar (bot-avatars, MIT) mounted in the notch. */
export function createFace(host: HTMLElement, options: FaceOptions): Face {
  const root = createRoot(host)
  let expression: Expression = 'idle'
  let running = false
  let reduced = options.reducedMotion
  let size = 25

  const render = (): void => {
    host.dataset.state = partnerState(expression)
    // flushSync: the notch changes expression and size in one go; no frame should show the old look.
    flushSync(() => root.render(
      createElement(BotAvatar, {
        ...PARTNER_LOOK,
        state: partnerState(expression),
        size,
        paused: !running || reduced,
        interactive: false,
        theme: 'dark',
        'aria-hidden': true,
      }),
    ))
  }
  render()

  return {
    // 'auto' (nothing real is happening) is the calm idle look.
    drive: (name) => { expression = name === 'auto' ? 'idle' : name; render() },
    pointer: () => {},
    start: () => { running = true; render() },
    stop: () => { running = false; render() },
    isRunning: () => running,
    setReducedMotion: (value) => { reduced = value; render() },
    setSize: (px) => { size = px; render() },
  }
}
