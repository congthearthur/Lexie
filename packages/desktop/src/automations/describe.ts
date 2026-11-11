import type { Rule } from './rule'

/** A rule in plain words, for the Rules list, the "Why?" chip and the editor's review step. No node or Electron code: the page uses it too. */
export function describeRule(rule: Rule, triggerDescription: (connector: string, name: string) => string | undefined): string {
  const what = (triggerDescription(rule.trigger.connector, rule.trigger.name) ?? `${rule.trigger.connector} ${rule.trigger.name}`).replace(/\.$/, '')
  const params = Object.entries(rule.trigger.params)
    .filter(([, value]) => value !== '')
    .map(([key, value]) => `${key} ${String(value)}`)
    .join(', ')
  const steps = rule.steps.map((step) => (step.type === 'tell' ? 'tell you' : `ask you to approve ${step.connector} ${step.tool}`)).join(', then ')
  return `When: ${what}${params === '' ? '' : ` (${params})`}. Then: ${steps}.`
}
