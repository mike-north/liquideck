/** Live deck failures cross lifecycle boundaries as Error objects. */

/**
 * Preserve an existing error's identity, stack and attached details. Other
 * thrown values carry their string representation as the failure message.
 */
export function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
