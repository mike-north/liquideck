/**
 * Match errors from Node's filesystem and process APIs. Each caller decides
 * which codes it can recover from for the operation it attempted.
 *
 * @param error - The value caught at the operation boundary.
 * @param code - The exact system error code to recognize.
 * @returns Whether the caught value is an Error carrying that code.
 * @internal
 */
export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
