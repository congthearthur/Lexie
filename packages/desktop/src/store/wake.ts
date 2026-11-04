import { isAwarenessOn, isNoticePending, type Settings } from './settings'

/**
 * What waking a sleeping Ultron for good saves: awareness on, and the first hello counted as given
 * (he only sleeps once the person has chosen off, so they know what he does). Undefined when he is
 * not asleep, or when the first hello is still due: a click on the bar must never skip it.
 */
export function wakePatch(settings: Pick<Settings, 'awarenessChoice' | 'awarenessNoticeSeen'>): Partial<Settings> | undefined {
  if (isAwarenessOn(settings) || isNoticePending(settings)) return undefined
  return { awarenessChoice: 'on', awarenessNoticeSeen: true }
}
