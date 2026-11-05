import type { AskInput } from '../ask/input'

/**
 * Where a typed request goes. Anything with the screen attached stays on the plain ask: text read
 * from a screen can carry someone else's instructions, so it never meets tools that write.
 */
export function routeAsk(input: AskInput, hasTools: boolean): 'agent' | 'ask' {
  return hasTools && !input.includeScreen ? 'agent' : 'ask'
}
