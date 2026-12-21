/**
 * Fork (snotra): the artifact under which the pane shows an MCP App moved from the thread. Kept
 * apart from `mcpAppPanel.tsx`, which reads the store, so `utils/artifacts` can name the type
 * without importing the store it is itself imported by.
 */
export const MCP_APP_ARTIFACT_TYPE = 'application/vnd.snotra.mcp-app';
export const MCP_APP_ARTIFACT_ID = 'snotra-mcp-app';
