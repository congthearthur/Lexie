export type ProviderErrorKind =
  | 'rate_limit'
  | 'auth'
  | 'bad_request'
  | 'server'
  | 'unknown'

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind
  readonly retryable: boolean

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { readonly retryable: boolean; readonly cause?: unknown },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ProviderError'
    this.kind = kind
    this.retryable = options.retryable
  }
}
