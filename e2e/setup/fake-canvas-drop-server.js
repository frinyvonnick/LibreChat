#!/usr/bin/env node

/**
 * Fork (snotra): Streamable-HTTP MCP fixture named `canvas-drop` in the e2e config.
 *
 * It offers `get_canvas` only, answering as the real canvas-drop server does: the page's `id`
 * and public `url` in a JSON text, or `canvas not found` as a tool error. The page card under
 * a `get_canvas` call reads both from that answer. Mirrors `fake-mcp-http-server.js`.
 */

const http = require('http');
const { randomUUID } = require('crypto');
const z = require('zod/v4');
const { keepIdleConnections } = require('./keepalive');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const {
  StreamableHTTPServerTransport,
} = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

/** Must match the `canvas-drop` server URL in e2e/config/librechat.e2e.yaml. */
const PORT = parseInt(process.env.E2E_CANVAS_DROP_PORT || '8795', 10);
/** The one page this fixture knows; any other reference is not found. */
const KNOWN_PAGE = { id: 'suivi-essai', url: 'https://suivi-essai.yvonnickfrin.page/' };

function createMcpServer() {
  const server = new McpServer({ name: 'canvas-drop', version: '1.0.0' });
  server.registerTool(
    'get_canvas',
    {
      description: 'Returns one canvas-drop page by id or reference (e2e fixture).',
      inputSchema: { id: z.string().optional(), ref: z.string().optional() },
    },
    async ({ id, ref }) => {
      const reference = id ?? ref;
      if (reference !== KNOWN_PAGE.id) {
        return { isError: true, content: [{ type: 'text', text: 'canvas not found' }] };
      }
      return { content: [{ type: 'text', text: JSON.stringify(KNOWN_PAGE) }] };
    },
  );
  return server;
}

/** @type {Map<string, InstanceType<typeof StreamableHTTPServerTransport>>} */
const sessions = new Map();

const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  if (url.pathname !== '/mcp') {
    res.writeHead(404);
    res.end();
    return;
  }

  const sessionId = req.headers['mcp-session-id'];
  let transport = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (!transport) {
    transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
    const mcp = createMcpServer();
    await mcp.connect(transport);
  }

  await transport.handleRequest(req, res);

  if (transport.sessionId && !sessions.has(transport.sessionId)) {
    sessions.set(transport.sessionId, transport);
    transport.onclose = () => sessions.delete(transport.sessionId);
  }
});

keepIdleConnections(httpServer);
/** Every local address: the config reaches it as `localhost`, which may resolve to IPv6. */
httpServer.listen(PORT, () => {
  console.log(`[e2e] fake canvas-drop MCP server listening on port ${PORT}`);
});
