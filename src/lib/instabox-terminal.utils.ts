/** Shared provider-error parsing for InstaBox machine lifecycle operations. */
export function isInstaBoxMachineNotFoundError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /InstaBox API 404\s+\[(?:machine_not_found|not_found)\]/i.test(message) ||
    /InstaBox API 404(?:\s+\[[^\]]+\])?:.*machine[_ ]not found/i.test(message);
}
