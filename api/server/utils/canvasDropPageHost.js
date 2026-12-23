/**
 * Fork (snotra): canvas-drop serves its pages on `<slug>.<host of its MCP server>`. The startup
 * config hands this host to the client, which checks reply links to pages against it.
 */
const CANVAS_DROP_SERVER_NAME = 'canvas-drop';

/**
 * @param {unknown} serverUrl - `url` of the canvas-drop MCP server
 * @returns {string | null} its host, e.g. `yvonnickfrin.page`
 */
function readCanvasDropPageBaseHost(serverUrl) {
  if (typeof serverUrl !== 'string') {
    return null;
  }
  try {
    return new URL(serverUrl).hostname || null;
  } catch {
    return null;
  }
}

/**
 * The startup config entry for the host canvas-drop pages live under, read from the canvas-drop
 * MCP server of `librechat.yaml` only (`appConfig.mcpConfig`, never a server a person added).
 * Empty when that server is not configured: the client keeps its default.
 * @param {object | undefined} appConfig
 * @returns {{ canvasDropPageBaseHost?: string }}
 */
function buildCanvasDropPayload(appConfig) {
  const host = readCanvasDropPageBaseHost(appConfig?.mcpConfig?.[CANVAS_DROP_SERVER_NAME]?.url);
  return host ? { canvasDropPageBaseHost: host } : {};
}

module.exports = { CANVAS_DROP_SERVER_NAME, readCanvasDropPageBaseHost, buildCanvasDropPayload };
