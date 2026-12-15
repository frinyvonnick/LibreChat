/**
 * Fork (snotra) L1: `POST /api/canvas-drop/embed-link`, and its neighbour
 * `POST /api/canvas-drop/resolve-page`.
 *
 * The side panel asks here for a single-use link that opens one canvas-drop page in a frame.
 * The server calls the hidden MCP tool `create_embed_link` through the signed-in person's own
 * MCP connection to canvas-drop, checks the answer, and returns `{ embedUrl, expiresAt }` with
 * `pageBaseHost`, the host it checked the address against, for the client to check it again.
 * The link never reaches the model nor the stored conversation: the panel asks again on every
 * opening. The tool and server names are constants, so the body cannot steer the call.
 *
 * `resolve-page` turns the address of a page, as a reply writes it, into the canvas id the
 * embed link needs: the slug in the host is not that id. It calls `get_canvas` with the page
 * host as `ref`, the same way, and returns `{ canvasId, url }` only: never an embed link, which
 * the panel asks for itself when it opens, nor the publication token of the answer.
 */
const express = require('express');
const { logger } = require('@librechat/data-schemas');
const { CacheKeys, Permissions, PermissionTypes } = require('librechat-data-provider');
const { createSafeUser, generateCheckAccess } = require('@librechat/api');
const { getMCPManager, getMCPServersRegistry, getFlowStateManager } = require('~/config');
const { findToken, createToken, updateToken, deleteTokens, getRoleByName } = require('~/models');
const { resolveConfigServers } = require('~/server/services/MCP');
const { requireJwtAuth } = require('~/server/middleware');
const {
  CANVAS_DROP_SERVER_NAME,
  readCanvasDropPageBaseHost,
} = require('~/server/utils/canvasDropPageHost');
const { getLogStores } = require('~/cache');

const EMBED_LINK_TOOL_NAME = 'create_embed_link';
const RESOLVE_PAGE_TOOL_NAME = 'get_canvas';
/** Characters of a page address the resolve route reads at most. */
const PAGE_URL_MAX_LENGTH = 2048;
/** Milliseconds the route waits for canvas-drop before answering UPSTREAM_ERROR. */
const EMBED_LINK_TIMEOUT_MS = 20000;
const EMBED_ENTRY_PATH = '/.well-known/canvas-drop/embed';
/** Canvas ids are opaque; this keeps a path or a query out of the tool argument. */
const CANVAS_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** A page host is exactly one slug label in front of the canvas-drop base host. */
const PAGE_LABEL_PATTERN = /^[a-z0-9-]{1,63}$/;
/** Link tokens only: a session token (`cds1`) is never an entry address. */
const LINK_TOKEN_PATTERN = /^cdl1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const REFUSALS = [
  { match: (text) => text === 'canvas not found', status: 404, code: 'CANVAS_NOT_FOUND' },
  { match: (text) => text.startsWith('NOT_PUBLISHED:'), status: 409, code: 'CANVAS_NOT_PUBLISHED' },
  { match: (text) => text.startsWith('EMBED_DISABLED:'), status: 503, code: 'EMBED_DISABLED' },
];

/** Errors after which only a new OAuth consent helps; matched by name across bundles. */
const REAUTH_ERROR_NAMES = new Set([
  'OAuthPromptUnattendedError',
  'MCPAuthenticationRejectedError',
  'MCPAuthenticationRefreshError',
  'OpenIDReauthRequiredError',
  'ReauthenticationRequiredError',
]);

const failures = {
  invalidRequest: { status: 400, code: 'INVALID_REQUEST' },
  reauthRequired: { status: 424, code: 'MCP_REAUTH_REQUIRED' },
  embedDisabled: { status: 503, code: 'EMBED_DISABLED' },
  upstream: { status: 502, code: 'UPSTREAM_ERROR' },
};

/**
 * The body is exactly `{ canvasId }`. Any other key is refused rather than ignored, so a
 * caller cannot believe it chose a tool or a server.
 * @param {unknown} body
 * @returns {string | null}
 */
function readCanvasId(body) {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'canvasId') {
    return null;
  }
  const { canvasId } = body;
  return typeof canvasId === 'string' && CANVAS_ID_PATTERN.test(canvasId) ? canvasId : null;
}

/**
 * Checks the tool answer against the `create_embed_link` contract.
 * @param {string} text - `content[0].text` of the tool result
 * @param {string} baseHost - host of the canvas-drop MCP server, e.g. `yvonnickfrin.page`
 * @returns {{ embedUrl: string, expiresAt: string } | null}
 */
function readEmbedLink(text, baseHost) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const { embedUrl, expiresAt } = payload;
  if (typeof embedUrl !== 'string' || typeof expiresAt !== 'string') {
    return null;
  }
  if (Number.isNaN(Date.parse(expiresAt))) {
    return null;
  }
  let url;
  try {
    url = new URL(embedUrl);
  } catch {
    return null;
  }
  const suffix = `.${baseHost}`;
  const label = url.hostname.endsWith(suffix) ? url.hostname.slice(0, -suffix.length) : '';
  const params = [...url.searchParams.keys()];
  const isEntryAddress =
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    url.hash === '' &&
    PAGE_LABEL_PATTERN.test(label) &&
    url.pathname === EMBED_ENTRY_PATH &&
    params.length === 1 &&
    params[0] === 't' &&
    LINK_TOKEN_PATTERN.test(url.searchParams.get('t') ?? '');
  return isEntryAddress ? { embedUrl, expiresAt } : null;
}

/**
 * @param {string} text
 * @returns {{ status: number, code: string }}
 */
function classifyRefusal(text) {
  const refusal = REFUSALS.find(({ match }) => match(text));
  return refusal ? { status: refusal.status, code: refusal.code } : failures.upstream;
}

/**
 * The canvas-drop server of the signed-in person and the host its pages live on, or `null`
 * when none is configured.
 * @param {import('express').Request} req
 */
async function loadCanvasDrop(req) {
  const user = createSafeUser(req.user);
  const configServers = await resolveConfigServers(req);
  const serverConfig = await getMCPServersRegistry().getServerConfig(
    CANVAS_DROP_SERVER_NAME,
    user.id,
    configServers,
    user.role,
  );
  const baseHost = readCanvasDropPageBaseHost(serverConfig?.url);
  if (!serverConfig || !baseHost) {
    return null;
  }
  return { user, serverConfig, baseHost };
}

/**
 * Calls one canvas-drop tool with the person's MCP connection. The call is unattended: nobody
 * follows an OAuth prompt from here, so the first prompt ends the call at once with
 * `OAuthPromptUnattendedError` instead of waiting the whole timeout for a sign-in.
 * @param {{ user: object, serverConfig: object }} canvasDrop
 * @param {{ toolName: string, toolArguments: object, signal: AbortSignal }} call
 * @returns {Promise<string>} `content[0].text` of the tool result
 */
async function callCanvasDropTool({ user, serverConfig }, { toolName, toolArguments, signal }) {
  const [text] = await getMCPManager(user.id).callTool({
    user,
    serverName: CANVAS_DROP_SERVER_NAME,
    serverConfig,
    toolName,
    provider: 'openai',
    toolArguments,
    options: { signal },
    flowManager: getFlowStateManager(getLogStores(CacheKeys.FLOWS)),
    tokenMethods: { findToken, createToken, updateToken, deleteTokens },
    unattended: true,
  });
  return typeof text === 'string' ? text : '';
}

/**
 * Calls `create_embed_link` for one canvas id.
 * @param {{ req: import('express').Request, canvasId: string, signal: AbortSignal }} args
 * @returns {Promise<{ configured: false } | { configured: true, text: string, baseHost: string }>}
 */
async function callEmbedTool({ req, canvasId, signal }) {
  const canvasDrop = await loadCanvasDrop(req);
  if (canvasDrop == null) {
    return { configured: false };
  }
  const text = await callCanvasDropTool(canvasDrop, {
    toolName: EMBED_LINK_TOOL_NAME,
    toolArguments: { id: canvasId },
    signal,
  });
  return { configured: true, text, baseHost: canvasDrop.baseHost };
}

/** @type {import('express').RequestHandler} */
async function createEmbedLink(req, res) {
  const send = ({ status, code }) => res.status(status).json({ code });
  res.set('Cache-Control', 'no-store');
  const canvasId = readCanvasId(req.body);
  if (canvasId == null) {
    return send(failures.invalidRequest);
  }

  const signal = AbortSignal.timeout(EMBED_LINK_TIMEOUT_MS);
  try {
    const result = await callEmbedTool({ req, canvasId, signal });
    if (!result.configured) {
      return send(failures.embedDisabled);
    }
    const link = readEmbedLink(result.text, result.baseHost);
    if (link != null) {
      return res.status(200).json({ ...link, pageBaseHost: result.baseHost });
    }
    const failure = classifyRefusal(result.text);
    if (failure === failures.upstream) {
      logger.warn('[canvasDropEmbed] create_embed_link answered outside its contract');
    }
    return send(failure);
  } catch (error) {
    return send(classifyCallError(error, EMBED_LINK_TOOL_NAME));
  }
}

/**
 * @param {unknown} error - thrown by the MCP call
 * @param {string} toolName
 * @returns {{ status: number, code: string }}
 */
function classifyCallError(error, toolName) {
  if (REAUTH_ERROR_NAMES.has(error?.name)) {
    return failures.reauthRequired;
  }
  // Only the error class: its message may echo the connection or the tool answer.
  logger.warn(`[canvasDropEmbed] ${toolName} failed (${error?.name ?? 'unknown'})`);
  return failures.upstream;
}

/**
 * The body is exactly `{ pageUrl }`, a string short enough to read.
 * @param {unknown} body
 * @returns {string | null}
 */
function readPageUrlBody(body) {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'pageUrl') {
    return null;
  }
  const { pageUrl } = body;
  return typeof pageUrl === 'string' && pageUrl.length <= PAGE_URL_MAX_LENGTH ? pageUrl : null;
}

/**
 * The page origin of an address: `https://<one slug label>.<base host>/`, without credentials
 * or port, or `null`. Path, query and fragment are dropped: only the host names the page.
 * @param {unknown} value
 * @param {string} baseHost
 * @returns {string | null}
 */
function readPageOrigin(value, baseHost) {
  if (typeof value !== 'string') {
    return null;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const suffix = `.${baseHost}`;
  const label = url.hostname.endsWith(suffix) ? url.hostname.slice(0, -suffix.length) : '';
  const isPageAddress =
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    PAGE_LABEL_PATTERN.test(label);
  return isPageAddress ? `${url.origin}/` : null;
}

/**
 * Checks a `get_canvas` answer: a canvas id, and a page address on the host that was asked.
 * @param {string} text
 * @param {string} pageOrigin - `https://<slug>.<base host>/`
 * @param {string} baseHost
 * @returns {{ canvasId: string, url: string } | null}
 */
function readResolvedPage(text, pageOrigin, baseHost) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const { id, url } = payload;
  if (typeof id !== 'string' || !CANVAS_ID_PATTERN.test(id)) {
    return null;
  }
  return readPageOrigin(url, baseHost) === pageOrigin ? { canvasId: id, url: pageOrigin } : null;
}

/** @type {import('express').RequestHandler} */
async function resolvePage(req, res) {
  const send = ({ status, code }) => res.status(status).json({ code });
  res.set('Cache-Control', 'no-store');
  const pageUrl = readPageUrlBody(req.body);
  if (pageUrl == null) {
    return send(failures.invalidRequest);
  }

  const signal = AbortSignal.timeout(EMBED_LINK_TIMEOUT_MS);
  try {
    const canvasDrop = await loadCanvasDrop(req);
    if (canvasDrop == null) {
      return send(failures.embedDisabled);
    }
    const pageOrigin = readPageOrigin(pageUrl, canvasDrop.baseHost);
    if (pageOrigin == null) {
      return send(failures.invalidRequest);
    }
    const text = await callCanvasDropTool(canvasDrop, {
      toolName: RESOLVE_PAGE_TOOL_NAME,
      toolArguments: { ref: pageOrigin, view: 'brief' },
      signal,
    });
    const page = readResolvedPage(text, pageOrigin, canvasDrop.baseHost);
    if (page != null) {
      return res.status(200).json(page);
    }
    const failure = classifyRefusal(text);
    if (failure === failures.upstream) {
      logger.warn('[canvasDropEmbed] get_canvas answered outside its contract');
    }
    return send(failure);
  } catch (error) {
    return send(classifyCallError(error, RESOLVE_PAGE_TOOL_NAME));
  }
}

const checkMCPUse = generateCheckAccess({
  permissionType: PermissionTypes.MCP_SERVERS,
  permissions: [Permissions.USE],
  getRoleByName,
});

const router = express.Router();
router.post('/embed-link', requireJwtAuth, checkMCPUse, createEmbedLink);
router.post('/resolve-page', requireJwtAuth, checkMCPUse, resolvePage);

module.exports = router;
module.exports.readEmbedLink = readEmbedLink;
