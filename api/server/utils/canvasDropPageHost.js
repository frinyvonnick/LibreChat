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

module.exports = { CANVAS_DROP_SERVER_NAME, readCanvasDropPageBaseHost };
