/**
 * Fork (snotra) tool-search-telemetry. A `tool_search` leaves one line, joined to its execution
 * line by `gen_ai.tool.call.id`: the length of the query and the number of tools named, never
 * the query (model text drawn from the conversation, which may name a person) nor the result.
 * `resolveLogtoSubject` gives the user's Logto `sub`, the user identifier shared by every service
 * (decision of 30/12), or `unknown`. A Logto sub is taken as 12 to 21 lowercase letters and
 * digits: the two known subs have 12 characters, and 21 is the size of Logto's long ids, not
 * checked here. The Snotra box relay uses the same pattern on its branch `m39-relais-front-inconnu`,
 * not yet merged. A LibreChat id (24 hex digits), a name or an address is refused.
 */
import { logger } from '@librechat/data-schemas';

export const TOOL_SEARCH_RESULT_EVENT = 'librechat.tool_search.result';
export const UNKNOWN_SUBJECT = 'unknown';
const LOGTO_SUBJECT_PATTERN = /^[a-z0-9]{12,21}$/;

type SearchOutput = { tools?: unknown; tools_by_server?: unknown };

/** Tools named by the search; the SDK answers in plain text when it found none. */
function describeResult(content: unknown): { count: number; format: 'json' | 'text' } {
  if (typeof content !== 'string') {
    return { count: 0, format: 'text' };
  }
  let output: SearchOutput;
  try {
    output = JSON.parse(content) as SearchOutput;
  } catch {
    return { count: 0, format: 'text' };
  }
  if (output == null || typeof output !== 'object') {
    return { count: 0, format: 'text' };
  }
  const listed = Array.isArray(output.tools) ? output.tools.length : 0;
  const byServer =
    output.tools_by_server != null && typeof output.tools_by_server === 'object'
      ? Object.values(output.tools_by_server).reduce<number>(
          (count, tools) => count + (Array.isArray(tools) ? tools.length : 0),
          0,
        )
      : 0;
  return { count: listed + byServer, format: 'json' };
}

export function logToolSearchResult(toolCallId: unknown, input: unknown, content: unknown): void {
  try {
    const query =
      input != null && typeof input === 'object' && 'query' in input ? input.query : undefined;
    const { count, format } = describeResult(content);
    logger.info(TOOL_SEARCH_RESULT_EVENT, {
      'event.name': TOOL_SEARCH_RESULT_EVENT,
      ...(typeof toolCallId === 'string' &&
        toolCallId !== '' && { 'gen_ai.tool.call.id': toolCallId }),
      'librechat.tool_search.query_length': typeof query === 'string' ? query.length : 0,
      'librechat.tool_search.result_count': count,
      'librechat.tool_search.result_format': format,
    });
  } catch {
    // Telemetry must not alter the search.
  }
}

export function resolveLogtoSubject(user: unknown): string {
  const subject =
    user != null && typeof user === 'object' && 'openidId' in user ? user.openidId : undefined;
  return typeof subject === 'string' && LOGTO_SUBJECT_PATTERN.test(subject)
    ? subject
    : UNKNOWN_SUBJECT;
}
