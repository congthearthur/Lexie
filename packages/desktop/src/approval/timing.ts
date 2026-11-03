/** How long the finished approval card stays on screen before the overlay closes. */
export const APPROVAL_LINGER_MS = 2000

/**
 * A proposal ignores Approve for this long after it first appears, so a double click aimed at
 * the previous card can never approve the next one before the user has seen it.
 */
export const APPROVE_ARM_MS = 400
