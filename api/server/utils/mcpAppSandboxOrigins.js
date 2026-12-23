/**
 * Fork (snotra): a sandbox origin of its own for the MCP Apps of a server the operator names.
 *
 * Upstream keeps every App View opaque, on one sandbox origin shared by all servers. An App that
 * frames a site (canvas-drop pages) needs a View with an origin: a framed page inherits the
 * opacity of its parent, and an opaque page has no storage and no CORS. A View that is not opaque
 * is only safe on an origin no other server shares, the model of Claude
 * (`{hash}.claudemcpcontent.com` per connector) and of the MCP Apps reference host.
 *
 * `MCP_APP_DEDICATED_SANDBOXES` lists `server=url` pairs, separated by spaces or commas, each url
 * the sandbox route served on a host of its own. The client loads that server's Apps from its url;
 * the route marks the proxy it serves on such a host, and only a marked proxy grants
 * `allow-same-origin` to its View. Never a wildcard host: the Apps of other servers would share it.
 *
 * Never the host of the chat (`DOMAIN_CLIENT`, `DOMAIN_SERVER`) or of the shared sandbox
 * (`mcpAppSandbox.url`) either: a View with an origin there would reach the chat, or the proxies of
 * every other server. Plain http only on a loopback name. Each dropped entry is warned once.
 *
 * What it costs: on its host, the View (`srcdoc` with `allow-same-origin`) has the origin of its
 * proxy, so the named server is trusted with that proxy. The host is also on the site of the chat
 * (`yvonnickfrin.dev`): the browser sends it the chat's `SameSite=Lax` cookies scoped to the parent
 * domain, and a script there reads the non-HttpOnly ones. LibreChat sets its own cookies host-only.
 */

const { logger } = require('@librechat/data-schemas');

const DEDICATED_ORIGIN_PLACEHOLDER = '/*__DEDICATED_ORIGIN__*/';
const DEDICATED_ORIGIN_MARKER = 'window.__MCP_SANDBOX_DEDICATED_ORIGIN = true;';
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** Labels only: no wildcard, no IPv6 literal, no empty label. */
const HOST_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/**
 * @param {string} value - one url of the setting
 * @returns {URL | null} the url when it can serve a dedicated sandbox
 */
function readSandboxUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const valid =
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    !value.includes('*') &&
    HOST_PATTERN.test(url.hostname);
  return valid ? url : null;
}

/** Hosts where a sandbox may be served over plain http: the loopback names of a local run. */
function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1';
}

/**
 * @param {unknown[]} urls - the chat urls (`DOMAIN_CLIENT`, `DOMAIN_SERVER`) and the shared
 *   sandbox url; an absent or malformed one is skipped
 * @returns {Set<string>} their host names, port aside: cookies ignore the port
 */
function readReservedHosts(urls) {
  const hosts = new Set();
  for (const value of urls) {
    if (typeof value !== 'string' || value === '') {
      continue;
    }
    try {
      hosts.add(new URL(value).hostname.toLowerCase());
    } catch {
      /* not a url: nothing to reserve */
    }
  }
  return hosts;
}

/**
 * @param {unknown} raw - `MCP_APP_DEDICATED_SANDBOXES`
 * @param {{ reservedUrls?: unknown[], onRejected?: (rejection: { entry: string, reason: string }) => void }} [options]
 *   - `reservedUrls`: the chat and the shared sandbox, whose hosts no server may take: a View
 *   with an origin there would reach the chat or the proxies of every other server.
 *   `onRejected` hears each dropped entry and why.
 * @returns {Record<string, string>} the sandbox url of each server; a server named twice, or
 *   sharing its host with another, gets none
 */
function readDedicatedSandboxes(raw, { reservedUrls = [], onRejected = () => {} } = {}) {
  if (typeof raw !== 'string') {
    return {};
  }
  const reserved = readReservedHosts(reservedUrls);
  const entries = [];
  for (const token of raw
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)) {
    const separator = token.indexOf('=');
    const serverName = token.slice(0, separator);
    const url = separator > 0 ? readSandboxUrl(token.slice(separator + 1)) : null;
    if (url == null || !SERVER_NAME_PATTERN.test(serverName)) {
      onRejected({ entry: token, reason: 'invalid_entry' });
    } else if (url.protocol !== 'https:' && !isLocalHost(url.hostname)) {
      onRejected({ entry: token, reason: 'https_required' });
    } else if (reserved.has(url.hostname)) {
      onRejected({ entry: token, reason: 'reserved_host' });
    } else {
      entries.push({ token, serverName, url });
    }
  }
  const sandboxes = {};
  for (const entry of entries) {
    const sameName = entries.filter((other) => other.serverName === entry.serverName);
    const sameHost = entries.filter((other) => other.url.hostname === entry.url.hostname);
    if (sameName.length > 1) {
      onRejected({ entry: entry.token, reason: 'server_named_twice' });
    } else if (sameHost.length > 1) {
      onRejected({ entry: entry.token, reason: 'shared_host' });
    } else {
      sandboxes[entry.serverName] = entry.url.href;
    }
  }
  return sandboxes;
}

/**
 * The client gives a dedicated sandbox to the Apps of a server by its name. Only the servers of
 * `librechat.yaml` get one: upstream reserves their names, so no server a person adds can take
 * the name, and with it the origin and the trust, of an operator's server.
 * @param {Record<string, string>} sandboxes
 * @param {Record<string, unknown> | undefined} configuredServers - `appConfig.mcpConfig`, the
 *   MCP servers of librechat.yaml
 * @returns {{ mcpAppDedicatedSandboxes?: Record<string, string> }} the startup config field
 */
function buildDedicatedSandboxesPayload(sandboxes, configuredServers) {
  const kept = Object.fromEntries(
    Object.entries(sandboxes).filter(
      ([serverName]) =>
        configuredServers != null &&
        Object.prototype.hasOwnProperty.call(configuredServers, serverName),
    ),
  );
  return Object.keys(kept).length > 0 ? { mcpAppDedicatedSandboxes: kept } : {};
}

/**
 * @param {unknown} hostHeader - `Host` of the sandbox request
 * @param {Record<string, string>} sandboxes
 */
function isDedicatedSandboxHost(hostHeader, sandboxes) {
  if (typeof hostHeader !== 'string') {
    return false;
  }
  const host = hostHeader.toLowerCase();
  return Object.values(sandboxes).some((url) => new URL(url).host === host);
}

/** @param {string} html - `mcp-sandbox.html` */
function markDedicatedSandbox(html) {
  if (!html.includes(DEDICATED_ORIGIN_PLACEHOLDER)) {
    throw new Error('mcp-sandbox.html has no dedicated origin placeholder');
  }
  return html.replace(DEDICATED_ORIGIN_PLACEHOLDER, DEDICATED_ORIGIN_MARKER);
}

/**
 * @param {{ shared: Function, dedicated: Function, sandboxes: Record<string, string>, getReservedUrls?: () => Promise<unknown[]> }} handlers
 *   - the sandbox route serving the plain proxy, and the one serving the marked proxy.
 *   `getReservedUrls` reads, at each request, the urls whose hosts stay shared (the shared
 *   sandbox lives in the app config); when it fails, the plain proxy is served.
 */
function chooseSandboxHandler({ shared, dedicated, sandboxes, getReservedUrls = async () => [] }) {
  if (Object.keys(sandboxes).length === 0) {
    return shared;
  }
  return async (req, res, next) => {
    if (!isDedicatedSandboxHost(req.headers.host, sandboxes)) {
      return shared(req, res, next);
    }
    let reserved;
    try {
      reserved = readReservedHosts(await getReservedUrls());
    } catch {
      return shared(req, res, next);
    }
    const hostname = String(req.headers.host).toLowerCase().replace(/:\d+$/, '');
    return (reserved.has(hostname) ? shared : dedicated)(req, res, next);
  };
}

/**
 * The MCP Apps controller, its sandbox route split by host when a server has a dedicated sandbox.
 * Without one, the controller itself: nothing changes upstream.
 * @param {{ controller: { serveMCPSandbox: Function }, createDedicated: () => { serveMCPSandbox: Function }, sandboxes: Record<string, string>, getReservedUrls?: () => Promise<unknown[]> }} options
 *   - `createDedicated` builds the controller whose sandbox route serves the marked proxy
 */
function withDedicatedSandboxes({ controller, createDedicated, sandboxes, getReservedUrls }) {
  if (Object.keys(sandboxes).length === 0) {
    return controller;
  }
  return {
    ...controller,
    serveMCPSandbox: chooseSandboxHandler({
      shared: controller.serveMCPSandbox,
      dedicated: createDedicated().serveMCPSandbox,
      sandboxes,
      getReservedUrls,
    }),
  };
}

/**
 * @param {{ warn: (message: string) => void }} logger
 * @returns {(rejection: { entry: string, reason: string }) => void} the `onRejected` that warns
 *   once per entry and reason: the setting is read at startup and again by each config request
 */
function createRejectionWarner(logger) {
  const warned = new Set();
  return ({ entry, reason }) => {
    const key = `${reason} ${entry}`;
    if (warned.has(key)) {
      return;
    }
    warned.add(key);
    logger.warn(`[MCP_APP_DEDICATED_SANDBOXES] entry dropped (${reason}): ${entry}`);
  };
}

/**
 * @param {unknown} sharedSandboxUrl - `mcpAppSandbox.url` of the app config
 * @returns {unknown[]} the urls whose hosts no dedicated sandbox may take: the chat and the
 *   shared sandbox
 */
function deploymentReservedUrls(sharedSandboxUrl) {
  return [process.env.DOMAIN_CLIENT, process.env.DOMAIN_SERVER, sharedSandboxUrl];
}

const warnRejected = createRejectionWarner(logger);

/**
 * `MCP_APP_DEDICATED_SANDBOXES` as this deployment reads it, each dropped entry warned once.
 * @param {unknown} [sharedSandboxUrl] - `mcpAppSandbox.url`, when the app config is at hand
 */
function readDeploymentSandboxes(sharedSandboxUrl) {
  return readDedicatedSandboxes(process.env.MCP_APP_DEDICATED_SANDBOXES, {
    reservedUrls: deploymentReservedUrls(sharedSandboxUrl),
    onRejected: warnRejected,
  });
}

module.exports = {
  DEDICATED_ORIGIN_PLACEHOLDER,
  readReservedHosts,
  readDedicatedSandboxes,
  buildDedicatedSandboxesPayload,
  isDedicatedSandboxHost,
  markDedicatedSandbox,
  chooseSandboxHandler,
  withDedicatedSandboxes,
  createRejectionWarner,
  deploymentReservedUrls,
  readDeploymentSandboxes,
};
