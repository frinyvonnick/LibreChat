/**
 * Fork (snotra): canvas-drop serves its pages on `<slug>.<host of its MCP server>`. The embed
 * route checks entry addresses against this host, and the startup config hands it to the
 * client, which checks page addresses against it in turn.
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

module.exports = { CANVAS_DROP_SERVER_NAME, readCanvasDropPageBaseHost };
