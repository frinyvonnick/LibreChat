/** An error class name as JavaScript spells it; anything else is not logged. */
const ERROR_NAME_PATTERN = /^[A-Za-z_$][\w$]*$/;

/**
 * The class of a failed MCP instructions lookup, fit for a log line: the error's name only.
 * Upstream (#14425) keeps the message out of this log, since it may echo content; the name
 * still tells a timeout from a connection or configuration failure, which the bare line did
 * not, so the block the failure drops from the system message can be traced.
 */
export function describeInstructionsLookupError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UnknownError';
  }
  return ERROR_NAME_PATTERN.test(error.name) ? error.name : 'Error';
}
