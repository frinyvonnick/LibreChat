/**
 * Fork (snotra) L1: `POST /api/canvas-drop/embed-link`.
 *
 * The side panel asks here for a single-use link that opens one canvas-drop page in a frame.
 * The server calls the hidden MCP tool `create_embed_link` through the signed-in person's own
 * MCP connection to canvas-drop, checks the answer, and returns `{ embedUrl, expiresAt }`.
 * The link never reaches the model nor the stored conversation: the panel asks again on every
 * opening. The tool and server names are constants, so the body cannot steer the call.
 */
const express = require('express');
const { logger } = require('@librechat/data-schemas');
const { CacheKeys, Permissions, PermissionTypes } = require('librechat-data-provider');
const { createSafeUser, generateCheckAccess } = require('@librechat/api');
const { getMCPManager, getMCPServersRegistry, getFlowStateManager } = require('~/config');
const { findToken, createToken, updateToken, deleteTokens, getRoleByName } = require('~/models');
const { resolveConfigServers } = require('~/server/services/MCP');
const { requireJwtAuth } = require('~/server/middleware');
const { getLogStores } = require('~/cache');

const CANVAS_DROP_SERVER_NAME = 'canvas-drop';
const EMBED_LINK_TOOL_NAME = 'create_embed_link';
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
 * @param {unknown} serverUrl
 * @returns {string | null}
 */
function readBaseHost(serverUrl) {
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
 * Calls `create_embed_link` with the person's MCP connection. An OAuth prompt is not
 * forwarded anywhere: it only marks the call as needing a reconnection.
 * @param {{ req: import('express').Request, canvasId: string, signal: AbortSignal,
 *   onReauthRequired: () => void }} args
 * @returns {Promise<{ configured: false } | { configured: true, text: string, baseHost: string }>}
 */
async function callEmbedTool({ req, canvasId, signal, onReauthRequired }) {
  const user = createSafeUser(req.user);
  const configServers = await resolveConfigServers(req);
  const serverConfig = await getMCPServersRegistry().getServerConfig(
    CANVAS_DROP_SERVER_NAME,
    user.id,
    configServers,
    user.role,
  );
  const baseHost = readBaseHost(serverConfig?.url);
  if (!serverConfig || !baseHost) {
    return { configured: false };
  }
  const [text] = await getMCPManager(user.id).callTool({
    user,
    serverName: CANVAS_DROP_SERVER_NAME,
    serverConfig,
    toolName: EMBED_LINK_TOOL_NAME,
    provider: 'openai',
    toolArguments: { id: canvasId },
    options: { signal },
    flowManager: getFlowStateManager(getLogStores(CacheKeys.FLOWS)),
    tokenMethods: { findToken, createToken, updateToken, deleteTokens },
    oauthStart: async () => {
      onReauthRequired();
    },
  });
  return { configured: true, text: typeof text === 'string' ? text : '', baseHost };
}

/** @type {import('express').RequestHandler} */
async function createEmbedLink(req, res) {
  const send = ({ status, code }) => res.status(status).json({ code });
  res.set('Cache-Control', 'no-store');
  const canvasId = readCanvasId(req.body);
  if (canvasId == null) {
    return send(failures.invalidRequest);
  }

  let reauthRequired = false;
  const signal = AbortSignal.timeout(EMBED_LINK_TIMEOUT_MS);
  try {
    const result = await callEmbedTool({
      req,
      canvasId,
      signal,
      onReauthRequired: () => {
        reauthRequired = true;
      },
    });
    if (!result.configured) {
      return send(failures.embedDisabled);
    }
    const link = readEmbedLink(result.text, result.baseHost);
    if (link != null) {
      return res.status(200).json(link);
    }
    const failure = classifyRefusal(result.text);
    if (failure === failures.upstream) {
      logger.warn('[canvasDropEmbed] create_embed_link answered outside its contract');
    }
    return send(failure);
  } catch (error) {
    if (reauthRequired || REAUTH_ERROR_NAMES.has(error?.name)) {
      return send(failures.reauthRequired);
    }
    // Only the error class: its message may echo the connection or the tool answer.
    logger.warn(`[canvasDropEmbed] create_embed_link failed (${error?.name ?? 'unknown'})`);
    return send(failures.upstream);
  }
}

const checkMCPUse = generateCheckAccess({
  permissionType: PermissionTypes.MCP_SERVERS,
  permissions: [Permissions.USE],
  getRoleByName,
});

const router = express.Router();
router.post('/embed-link', requireJwtAuth, checkMCPUse, createEmbedLink);

module.exports = router;
module.exports.readEmbedLink = readEmbedLink;
