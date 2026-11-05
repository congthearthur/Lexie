/** Collapses all whitespace (including line breaks) so one item always stays on one line. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** `{ key: value }`, or nothing when the value is absent or empty. */
export const optional = (key: string, value: string | undefined): Record<string, string> =>
  value === undefined || value === '' ? {} : { [key]: value }
