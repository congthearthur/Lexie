import type { BotAvatarState } from 'bot-avatars'
import type { Expression } from './view'

/** Lexie's face: the Partner (slate body: charcoal vanished on the black notch). Chosen by the owner on 13 Nov 2026 from the bot-avatars preview. */
export const PARTNER_LOOK = {
  type: 'pebble',
  color: '#5b6b82',
  shading: 'smooth',
  glasses: 'square',
  bowTie: true,
  accessoryColor: '#7a2e3a',
  face: 'eyes',
} as const

// shortcut: the library has three states, so annoyed and angry look idle; map them to a pose if they matter.
const STATE_OF: Readonly<Record<Expression, BotAvatarState>> = {
  idle: 'default',
  annoyed: 'default',
  angry: 'default',
  happy: 'working',
  thinking: 'working',
  sleepy: 'sleeping',
}

export function partnerState(expression: Expression): BotAvatarState {
  return STATE_OF[expression]
}
