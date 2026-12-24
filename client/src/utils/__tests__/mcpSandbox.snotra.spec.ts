import fs from 'fs';
import path from 'path';

/**
 * Fork (snotra): the bootstrap the sandbox proxy injects ahead of an MCP App, run as the opaque
 * View runs it. Firefox refuses a cross-origin WindowProxy as the `source` of a constructed
 * MessageEvent (measured on Firefox 162 on 24/12), and the App's transport keeps only messages
 * whose source is its parent, so the bootstrap must set `source` without the constructor.
 */
const SANDBOX_HTML = fs.readFileSync(
  path.join(__dirname, '../../../public/mcp-sandbox.html'),
  'utf8',
);
const PARENT_ORIGIN = 'http://localhost:3080';
const CHALLENGE = 'ui/notifications/sandbox-frame-challenge';
const LOAD = 'ui/notifications/sandbox-check-load';

/** The bootstrap script the proxy writes into the View document of a delivered resource. */
function bootstrapScript(): string {
  const start = SANDBOX_HTML.indexOf('<script>') + '<script>'.length;
  const source = SANDBOX_HTML.slice(start, SANDBOX_HTML.lastIndexOf('</script>'))
    .replace('/*__CSP_APPLIED__*/', 'window.__MCP_SANDBOX_CSP_APPLIED = true;')
    .replace('/*__VIEW_CSP__*/', 'window.__MCP_VIEW_CSP = "default-src \'none\'";');
  const listeners: Array<(event: unknown) => void> = [];
  const fakeWindow = {
    parent: { postMessage: () => undefined },
    location: { search: `?parentOrigin=${encodeURIComponent(PARENT_ORIGIN)}`, origin: 'null' },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      if (type === 'message') listeners.push(handler);
    },
    removeEventListener: () => undefined,
  };
  new Function('window', source)(fakeWindow);
  for (const handler of listeners) {
    handler({
      data: {
        jsonrpc: '2.0',
        method: 'ui/notifications/sandbox-resource-ready',
        params: { html: '<html><head></head><body>app</body></html>' },
      },
      origin: PARENT_ORIGIN,
      source: fakeWindow.parent,
    });
  }
  const srcdoc = document.body.querySelector('iframe')?.srcdoc ?? '';
  const parsed = new DOMParser().parseFromString(srcdoc, 'text/html');
  return parsed.head.querySelector('script')?.textContent ?? '';
}

type ViewListener = { handler: (event: unknown) => void; capture: boolean };

/** An opaque View whose MessageEvent refuses a `source` member, as Firefox does for its parent. */
function runInFirefoxLikeView(script: string) {
  const parent = { postMessage: jest.fn() };
  const port1 = {
    onmessage: null as null | ((event: { data: unknown }) => void),
    postMessage: jest.fn(),
    close: jest.fn(),
  };
  const listeners: ViewListener[] = [];
  const dispatched: Event[] = [];
  class FirefoxMessageEvent extends Event {
    data: unknown;
    origin: string;
    constructor(type: string, init: { data?: unknown; origin?: string; source?: unknown } = {}) {
      if (init.source !== undefined) {
        throw new TypeError(
          "MessageEvent constructor: 'source' member of MessageEventInit could not be converted to any of: WindowProxy, MessagePort, ServiceWorker.",
        );
      }
      super(type);
      this.data = init.data;
      this.origin = init.origin ?? '';
    }

    get source(): unknown {
      return null;
    }
  }
  class FakeChannel {
    port1 = port1;
    port2 = {};
  }
  const addEventListener = (
    type: string,
    handler: (event: unknown) => void,
    options?: boolean | { capture?: boolean },
  ) => {
    if (type !== 'message') return;
    const capture = typeof options === 'boolean' ? options : options?.capture === true;
    listeners.push({ handler, capture });
  };
  new Function(
    'MessageChannel',
    'MessageEvent',
    'parent',
    'addEventListener',
    'dispatchEvent',
    script,
  )(FakeChannel, FirefoxMessageEvent, parent, addEventListener, (event: Event) => {
    dispatched.push(event);
    return true;
  });
  return { parent, port1, listeners, dispatched };
}

describe('mcp-sandbox bootstrap (fork snotra)', () => {
  it('hands a host message to the App with its parent as source where MessageEvent refuses one', () => {
    const view = runInFirefoxLikeView(bootstrapScript());
    const message = { jsonrpc: '2.0', id: 0, result: { protocolVersion: '2026-01-26' } };

    expect(() => view.port1.onmessage?.({ data: { message } })).not.toThrow();

    expect(view.dispatched).toHaveLength(1);
    const event = view.dispatched[0] as Event & { data: unknown; source: unknown };
    expect(event.type).toBe('message');
    expect(event.data).toEqual(message);
    expect(event.source).toBe(view.parent);
  });

  it('still answers a liveness challenge through the View port', () => {
    const view = runInFirefoxLikeView(bootstrapScript());
    view.port1.onmessage?.({ data: { method: CHALLENGE, challenge: 'abc' } });
    expect(view.port1.postMessage).toHaveBeenCalledWith('abc');
    expect(view.dispatched).toHaveLength(0);
  });

  it('keeps the proxy load check away from the App, which would fail to parse it', () => {
    const view = runInFirefoxLikeView(bootstrapScript());
    const own = view.listeners.find(({ capture }) => capture);
    expect(own).toBeDefined();

    const stopImmediatePropagation = jest.fn();
    own?.handler({
      source: view.parent,
      data: { method: LOAD, challenge: 'proof' },
      stopImmediatePropagation,
    });

    expect(view.port1.postMessage).toHaveBeenCalledWith('proof');
    expect(stopImmediatePropagation).toHaveBeenCalled();
  });

  it('lets every other message from the parent reach the App', () => {
    const view = runInFirefoxLikeView(bootstrapScript());
    const own = view.listeners.find(({ capture }) => capture);
    const stopImmediatePropagation = jest.fn();
    own?.handler({
      source: view.parent,
      data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: {} },
      stopImmediatePropagation,
    });
    expect(stopImmediatePropagation).not.toHaveBeenCalled();
    expect(view.port1.postMessage).not.toHaveBeenCalled();
  });

  it('leaves a load check from anyone but the parent to the App, and proves nothing for it', () => {
    const view = runInFirefoxLikeView(bootstrapScript());
    const own = view.listeners.find(({ capture }) => capture);
    const stopImmediatePropagation = jest.fn();
    own?.handler({
      source: { postMessage: jest.fn() },
      data: { method: LOAD, challenge: 'forged' },
      stopImmediatePropagation,
    });
    expect(stopImmediatePropagation).not.toHaveBeenCalled();
    expect(view.port1.postMessage).not.toHaveBeenCalled();
  });
});
