export type SuggestionKind = 'reply' | 'summary' | 'explain'

/** One piece of help Ultron could offer. Lives in memory only and expires. */
export interface Suggestion {
  readonly id: string
  /** Stable key for "this window and this kind of help", independent of the text on it. */
  readonly itemKey: string
  readonly kind: SuggestionKind
  readonly title: string
  readonly reason: string
  readonly app: string
  readonly windowTitle: string
  /** Epoch milliseconds. */
  readonly createdAt: number
}
