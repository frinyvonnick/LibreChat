/**
 * Fork (snotra) mcp-error-lines: the fields an MCP error line carries so the SRE agent and OTel can
 * tell which server held a turn up, and in which conversation.
 *
 * Only a server the operator declared (`librechat.yaml` or the admin configuration) is named: the
 * upstream keeps the name of a server a person created out of the logs, and so does the fork. Such
 * a line gets no fields at all, so it stays the upstream line, word for word.
 */

const NAMED_SERVER_SOURCES = new Set(['yaml', 'config']);

/**
 * The extra arguments of the logger call: `[{ serverName, conversationId }]`, or none.
 * @param {{ serverName?: string; serverConfig?: { source?: string } | null; requestBody?: { conversationId?: string } | null }} params
 * @returns {Array<{ serverName?: string; conversationId?: string }>}
 */
function mcpErrorLineFields({ serverName, serverConfig, requestBody }) {
  if (!NAMED_SERVER_SOURCES.has(serverConfig?.source)) {
    return [];
  }
  return [{ serverName, conversationId: requestBody?.conversationId }];
}

module.exports = { mcpErrorLineFields };
