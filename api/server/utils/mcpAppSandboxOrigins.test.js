const {
  DEDICATED_ORIGIN_PLACEHOLDER,
  readDedicatedSandboxes,
  buildDedicatedSandboxesPayload,
  isDedicatedSandboxHost,
  markDedicatedSandbox,
  chooseSandboxHandler,
  withDedicatedSandboxes,
  createRejectionWarner,
  readDeploymentSandboxes,
  deploymentReservedUrls,
} = require('./mcpAppSandboxOrigins');

const CANVAS_URL = 'https://canvas-drop.sandbox.example.com/api/mcp/sandbox';

describe('readDedicatedSandboxes', () => {
  it('reads server=url pairs separated by spaces or commas', () => {
    expect(
      readDedicatedSandboxes(
        `canvas-drop=${CANVAS_URL}, other=http://other.sandbox.localhost:3080/api/mcp/sandbox`,
      ),
    ).toEqual({
      'canvas-drop': CANVAS_URL,
      other: 'http://other.sandbox.localhost:3080/api/mcp/sandbox',
    });
  });

  it('is empty when the setting is absent or blank', () => {
    expect(readDedicatedSandboxes(undefined)).toEqual({});
    expect(readDedicatedSandboxes('  ')).toEqual({});
  });

  it('refuses a wildcard host, which would let every app share one origin', () => {
    expect(
      readDedicatedSandboxes('canvas-drop=https://*.sandbox.example.com/api/mcp/sandbox'),
    ).toEqual({});
  });

  it('refuses a scheme other than http(s), credentials, a query or a fragment', () => {
    expect(
      readDedicatedSandboxes(
        [
          'a=javascript:alert(1)',
          'b=https://user:pass@b.example.com/api/mcp/sandbox',
          'c=https://c.example.com/api/mcp/sandbox?x=1',
          'd=https://d.example.com/api/mcp/sandbox#x',
          'e=not a url',
        ].join(' '),
      ),
    ).toEqual({});
  });

  it('refuses a malformed server name', () => {
    expect(readDedicatedSandboxes(`canvas.drop=${CANVAS_URL}`)).toEqual({});
    expect(readDedicatedSandboxes(`=${CANVAS_URL}`)).toEqual({});
  });

  it('drops every server that shares a host with another: one origin per server', () => {
    expect(
      readDedicatedSandboxes(
        `a=${CANVAS_URL} b=${CANVAS_URL} c=https://c.sandbox.example.com/api/mcp/sandbox`,
      ),
    ).toEqual({ c: 'https://c.sandbox.example.com/api/mcp/sandbox' });
  });

  it('drops a server named twice', () => {
    expect(
      readDedicatedSandboxes(`a=${CANVAS_URL} a=https://c.sandbox.example.com/api/mcp/sandbox`),
    ).toEqual({});
  });
});

describe('buildDedicatedSandboxesPayload', () => {
  const configured = { 'canvas-drop': { url: 'https://yvonnickfrin.page/mcp' } };

  it('hands the client the dedicated sandbox of each server', () => {
    expect(buildDedicatedSandboxesPayload({ 'canvas-drop': CANVAS_URL }, configured)).toEqual({
      mcpAppDedicatedSandboxes: { 'canvas-drop': CANVAS_URL },
    });
  });

  it('adds nothing when no server has one', () => {
    expect(buildDedicatedSandboxesPayload({}, configured)).toEqual({});
  });

  it('gives a sandbox host only to a server of librechat.yaml, never to one a person added', () => {
    expect(buildDedicatedSandboxesPayload({ 'canvas-drop': CANVAS_URL }, {})).toEqual({});
    expect(buildDedicatedSandboxesPayload({ 'canvas-drop': CANVAS_URL }, undefined)).toEqual({});
    expect(
      buildDedicatedSandboxesPayload(
        { 'canvas-drop': CANVAS_URL, other: 'https://other-sandbox.example.com/api/mcp/sandbox' },
        configured,
      ),
    ).toEqual({ mcpAppDedicatedSandboxes: { 'canvas-drop': CANVAS_URL } });
  });
});

describe('isDedicatedSandboxHost', () => {
  const sandboxes = {
    'canvas-drop': CANVAS_URL,
    local: 'http://canvas-drop.sandbox.localhost:3080/api/mcp/sandbox',
  };

  it('matches the exact host, port included, case aside', () => {
    expect(isDedicatedSandboxHost('canvas-drop.sandbox.example.com', sandboxes)).toBe(true);
    expect(isDedicatedSandboxHost('Canvas-Drop.Sandbox.Example.com', sandboxes)).toBe(true);
    expect(isDedicatedSandboxHost('canvas-drop.sandbox.localhost:3080', sandboxes)).toBe(true);
  });

  it('does not match the shared sandbox host, another port or a parent domain', () => {
    expect(isDedicatedSandboxHost('sandbox.example.com', sandboxes)).toBe(false);
    expect(isDedicatedSandboxHost('canvas-drop.sandbox.localhost:3081', sandboxes)).toBe(false);
    expect(isDedicatedSandboxHost('x.canvas-drop.sandbox.example.com', sandboxes)).toBe(false);
    expect(isDedicatedSandboxHost(undefined, sandboxes)).toBe(false);
  });
});

describe('markDedicatedSandbox', () => {
  it('replaces the placeholder with the trusted marker', () => {
    expect(markDedicatedSandbox(`<script>${DEDICATED_ORIGIN_PLACEHOLDER}</script>`)).toBe(
      '<script>window.__MCP_SANDBOX_DEDICATED_ORIGIN = true;</script>',
    );
  });

  it('fails loudly when the proxy has no placeholder, rather than serving it unmarked', () => {
    expect(() => markDedicatedSandbox('<script></script>')).toThrow(/placeholder/);
  });
});

describe('chooseSandboxHandler', () => {
  const sandboxes = { 'canvas-drop': CANVAS_URL };
  const shared = jest.fn();
  const dedicated = jest.fn();
  const handler = chooseSandboxHandler({ shared, dedicated, sandboxes });

  beforeEach(() => {
    shared.mockClear();
    dedicated.mockClear();
  });

  it('serves the marked proxy on a dedicated host', async () => {
    const req = { headers: { host: 'canvas-drop.sandbox.example.com' } };
    await handler(req, 'res', 'next');
    expect(dedicated).toHaveBeenCalledWith(req, 'res', 'next');
    expect(shared).not.toHaveBeenCalled();
  });

  it('serves the unmarked proxy everywhere else', async () => {
    const req = { headers: { host: 'sandbox.example.com' } };
    await handler(req, 'res', 'next');
    expect(shared).toHaveBeenCalledWith(req, 'res', 'next');
    expect(dedicated).not.toHaveBeenCalled();
  });

  it('is the shared handler itself when no server has a dedicated sandbox', () => {
    expect(chooseSandboxHandler({ shared, dedicated, sandboxes: {} })).toBe(shared);
  });
});

describe('withDedicatedSandboxes', () => {
  const controller = { serveMCPSandbox: jest.fn(), readMCPResource: jest.fn() };
  const dedicatedSandbox = jest.fn();
  const createDedicated = jest.fn(() => ({ serveMCPSandbox: dedicatedSandbox }));

  beforeEach(() => createDedicated.mockClear());

  it('is the controller itself, and builds nothing more, when no server has a dedicated sandbox', () => {
    expect(withDedicatedSandboxes({ controller, createDedicated, sandboxes: {} })).toBe(controller);
    expect(createDedicated).not.toHaveBeenCalled();
  });

  it('splits only the sandbox route by host otherwise', async () => {
    const split = withDedicatedSandboxes({
      controller,
      createDedicated,
      sandboxes: { 'canvas-drop': CANVAS_URL },
    });
    expect(split.readMCPResource).toBe(controller.readMCPResource);
    await split.serveMCPSandbox(
      { headers: { host: 'canvas-drop.sandbox.example.com' } },
      'res',
      'next',
    );
    expect(dedicatedSandbox).toHaveBeenCalledTimes(1);
    await split.serveMCPSandbox({ headers: { host: 'sandbox.example.com' } }, 'res', 'next');
    expect(controller.serveMCPSandbox).toHaveBeenCalledTimes(1);
  });
});

describe('hosts a dedicated sandbox may never take', () => {
  const CHAT = 'https://chat.example.com';
  const SHARED = 'https://sandbox.example.com/api/mcp/sandbox';

  it('refuses the chat host and the shared sandbox host, port aside', () => {
    expect(
      readDedicatedSandboxes(
        [
          'a=https://chat.example.com/api/mcp/sandbox',
          'b=https://chat.example.com:8443/api/mcp/sandbox',
          'c=https://sandbox.example.com/api/mcp/sandbox',
          `d=${CANVAS_URL}`,
        ].join(' '),
        { reservedUrls: [CHAT, SHARED] },
      ),
    ).toEqual({ d: CANVAS_URL });
  });

  it('ignores a reserved url that is absent or malformed', () => {
    expect(
      readDedicatedSandboxes(`d=${CANVAS_URL}`, { reservedUrls: [undefined, '', 'not a url'] }),
    ).toEqual({ d: CANVAS_URL });
  });

  it('requires https outside localhost', () => {
    expect(
      readDedicatedSandboxes(
        [
          'a=http://canvas-drop.sandbox.example.com/api/mcp/sandbox',
          'b=http://b.sandbox.localhost:3080/api/mcp/sandbox',
          'c=http://localhost:3081/api/mcp/sandbox',
        ].join(' '),
      ),
    ).toEqual({
      b: 'http://b.sandbox.localhost:3080/api/mcp/sandbox',
      c: 'http://localhost:3081/api/mcp/sandbox',
    });
  });

  it('names every entry it drops, and why', () => {
    const onRejected = jest.fn();
    readDedicatedSandboxes(
      [
        'a=http://a.example.com/api/mcp/sandbox',
        'b=https://chat.example.com/api/mcp/sandbox',
        'c=https://*.example.com/x',
        `d=${CANVAS_URL}`,
        `e=${CANVAS_URL}`,
        'f=https://f.example.com/x f=https://g.example.com/x',
        'h=https://h.example.com/x',
      ].join(' '),
      { reservedUrls: [CHAT], onRejected },
    );
    expect(onRejected.mock.calls.map(([rejection]) => rejection)).toEqual([
      { entry: 'a=http://a.example.com/api/mcp/sandbox', reason: 'https_required' },
      { entry: 'b=https://chat.example.com/api/mcp/sandbox', reason: 'reserved_host' },
      { entry: 'c=https://*.example.com/x', reason: 'invalid_entry' },
      { entry: `d=${CANVAS_URL}`, reason: 'shared_host' },
      { entry: `e=${CANVAS_URL}`, reason: 'shared_host' },
      { entry: 'f=https://f.example.com/x', reason: 'server_named_twice' },
      { entry: 'f=https://g.example.com/x', reason: 'server_named_twice' },
    ]);
  });

  it('serves the shared proxy on a dedicated host the deployment turned into its shared one', async () => {
    const shared = jest.fn();
    const dedicated = jest.fn();
    const handler = chooseSandboxHandler({
      shared,
      dedicated,
      sandboxes: { 'canvas-drop': CANVAS_URL },
      getReservedUrls: async () => [CANVAS_URL],
    });
    await handler({ headers: { host: 'canvas-drop.sandbox.example.com' } }, 'res', 'next');
    expect(shared).toHaveBeenCalledTimes(1);
    expect(dedicated).not.toHaveBeenCalled();
  });

  it('serves the shared proxy when the reserved hosts cannot be read', async () => {
    const shared = jest.fn();
    const dedicated = jest.fn();
    const handler = chooseSandboxHandler({
      shared,
      dedicated,
      sandboxes: { 'canvas-drop': CANVAS_URL },
      getReservedUrls: async () => {
        throw new Error('config unavailable');
      },
    });
    await handler({ headers: { host: 'canvas-drop.sandbox.example.com' } }, 'res', 'next');
    expect(shared).toHaveBeenCalledTimes(1);
    expect(dedicated).not.toHaveBeenCalled();
  });
});

describe('createRejectionWarner', () => {
  it('warns once per dropped entry and reason, naming both', () => {
    const logger = { warn: jest.fn() };
    const onRejected = createRejectionWarner(logger);
    onRejected({ entry: 'a=http://a.example.com/x', reason: 'https_required' });
    onRejected({ entry: 'a=http://a.example.com/x', reason: 'https_required' });
    onRejected({ entry: 'b=https://chat.example.com/x', reason: 'reserved_host' });
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls[0][0]).toContain('a=http://a.example.com/x');
    expect(logger.warn.mock.calls[0][0]).toContain('https_required');
    expect(logger.warn.mock.calls[1][0]).toContain('reserved_host');
  });
});

describe('the deployment reading of the setting', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('keeps the chat hosts and the shared sandbox host out', () => {
    process.env.DOMAIN_CLIENT = 'https://chat.example.com';
    process.env.DOMAIN_SERVER = 'https://api.example.com';
    process.env.MCP_APP_DEDICATED_SANDBOXES = [
      'a=https://chat.example.com/api/mcp/sandbox',
      'b=https://api.example.com/api/mcp/sandbox',
      'c=https://sandbox.example.com/api/mcp/sandbox',
      `d=${CANVAS_URL}`,
    ].join(' ');
    expect(readDeploymentSandboxes('https://sandbox.example.com/api/mcp/sandbox')).toEqual({
      d: CANVAS_URL,
    });
    expect(deploymentReservedUrls('https://sandbox.example.com/api/mcp/sandbox')).toEqual([
      'https://chat.example.com',
      'https://api.example.com',
      'https://sandbox.example.com/api/mcp/sandbox',
    ]);
  });
});
