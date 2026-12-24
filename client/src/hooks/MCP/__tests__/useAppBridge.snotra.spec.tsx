import React from 'react';
import { RecoilRoot } from 'recoil';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { UIResource } from 'librechat-data-provider';
import { APP_MOVE_COOLDOWN_MS, MCPAppSurfaceContext } from '~/snotra/mcpAppDisplay';
import type { MCPAppSurface } from '~/snotra/mcpAppDisplay';
import { fetchMCPResourceHtml, MAX_APP_VIEW_HEIGHT, validateMCPAppBinding } from '~/utils/mcpApps';
import { useAppBridge } from '~/hooks/MCP/useAppBridge';

/**
 * Fork (snotra): the display mode the bridge announces to an MCP App and its answer to
 * `ui/request-display-mode`. Without a handler the SDK answers « Method not found », and
 * Excalidraw's « Edit » does nothing (seen in the installed Safari app on 24/12).
 */

type HostContext = {
  displayMode?: string;
  availableDisplayModes?: string[];
  containerDimensions?: Record<string, number>;
};

class FakeAppBridge {
  static instances: FakeAppBridge[] = [];
  hostContext: HostContext;
  listeners = new Map<string, Array<(params: unknown) => void>>();
  hostContextChanges: unknown[] = [];
  sentChanges: unknown[] = [];
  oninitialized?: () => Promise<void>;
  onrequestdisplaymode?: (
    params: { mode: string },
    extra: { signal: AbortSignal },
  ) => Promise<{ mode: string }>;

  constructor(_t: unknown, _i: unknown, _c: unknown, options: { hostContext: HostContext }) {
    this.hostContext = options.hostContext;
    FakeAppBridge.instances.push(this);
  }

  addEventListener(type: string, listener: (params: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string) {
    (this.listeners.get(type) ?? []).forEach((listener) => listener({}));
  }

  async connect(transport: { start(): Promise<void> }) {
    await transport.start();
  }

  close() {}
  async sendSandboxResourceReady() {}
  async sendToolInput() {}
  async sendToolResult() {}
  setHostContext(params: unknown) {
    this.hostContextChanges.push(params);
  }

  sendHostContextChange(params: unknown) {
    this.sentChanges.push(params);
  }

  async teardownResource() {
    return {};
  }
}

jest.mock('@modelcontextprotocol/ext-apps/app-bridge', () => ({
  AppBridge: jest.fn(),
  PostMessageTransport: jest.fn(),
  buildAllowAttribute: () => '',
}));

jest.mock('~/utils/mcpApps', () => ({
  ...jest.requireActual('~/utils/mcpApps'),
  fetchMCPResourceHtml: jest.fn(),
  validateMCPAppBinding: jest.fn(),
}));

jest.mock('~/Providers', () => ({
  useOptionalMessagesOperations: () => ({ ask: jest.fn() }),
  useIsMessagesViewReadOnly: () => false,
  useMCPAppsPolicy: () => ({
    enabled: true,
    cspLimits: { maxSourcesPerDirective: 32, maxSerializedLength: 4096 },
  }),
}));

const { AppBridge } = jest.requireMock('@modelcontextprotocol/ext-apps/app-bridge') as {
  AppBridge: jest.Mock;
};

const resource = {
  resourceId: 'r1',
  uri: 'ui://excalidraw/mcp-app.html',
  mimeType: 'text/html;profile=mcp-app',
  toolName: 'create_view',
  serverName: 'excalidraw',
  serverBinding: 'binding-excalidraw',
} as UIResource;

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
};

function mount(surface: MCPAppSurface | undefined, rect = { width: 812, height: 640 }) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-sandbox-url', 'http://localhost:3080/api/mcp/sandbox');
  iframe.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
  document.body.appendChild(iframe);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <MCPAppSurfaceContext.Provider value={surface ?? { inPane: false }}>
          {children}
        </MCPAppSurfaceContext.Provider>
      </QueryClientProvider>
    </RecoilRoot>
  );
  renderHook(
    () =>
      useAppBridge({
        iframeRef: { current: iframe },
        resource,
        toolArgs: {},
        toolResult: { content: [] },
        userId: 'user-1',
        attempt: 0,
        onSizeChanged: jest.fn(),
      }),
    { wrapper },
  );
  return { bridge: FakeAppBridge.instances[FakeAppBridge.instances.length - 1], iframe };
}

/** The browser's user activation of the page, which a click in a child frame turns on. */
function setActivation(isActive: boolean) {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive, hasBeenActive: isActive },
  });
}

/** The App takes the focus: the page focus moves onto its frame and the window blurs. */
function focusFrame(iframe: HTMLIFrameElement) {
  iframe.tabIndex = 0;
  iframe.focus();
  window.dispatchEvent(new Event('blur'));
  act(() => {
    jest.advanceTimersByTime(1);
  });
}

/** The person clicks in the App: the frame takes the focus and the page gets the activation. */
function clickIn(iframe: HTMLIFrameElement) {
  focusFrame(iframe);
  setActivation(true);
}

let clock = Date.now();

const extra = () => ({ signal: new AbortController().signal });

describe('useAppBridge display mode (fork snotra)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // A move is remembered for the page: each test starts past the last one's cooldown.
    clock += APP_MOVE_COOLDOWN_MS + 1;
    jest.setSystemTime(clock);
    FakeAppBridge.instances = [];
    AppBridge.mockImplementation(
      (t: unknown, i: unknown, c: unknown, o: { hostContext: HostContext }) =>
        new FakeAppBridge(t, i, c, o),
    );
    (fetchMCPResourceHtml as jest.Mock).mockResolvedValue({ html: '<p>app</p>' });
    (validateMCPAppBinding as jest.Mock).mockResolvedValue(undefined);
    document.body.innerHTML = '';
    setActivation(false);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('offers fullscreen in the thread where the view can move to the pane', async () => {
    const { bridge } = mount({ inPane: false, move: jest.fn() });
    await flush();
    expect(bridge.hostContext.displayMode).toBe('inline');
    expect(bridge.hostContext.availableDisplayModes).toEqual(['inline', 'fullscreen']);
    expect(bridge.hostContext.containerDimensions).toEqual({
      width: 812,
      maxHeight: MAX_APP_VIEW_HEIGHT,
    });
  });

  it('moves the view to the pane when the person clicked « Edit » in the App', async () => {
    const move = jest.fn();
    const { bridge, iframe } = mount({ inPane: false, move });
    await flush();
    clickIn(iframe);

    const answer = await bridge.onrequestdisplaymode?.({ mode: 'fullscreen' }, extra());

    expect(answer).toEqual({ mode: 'fullscreen' });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('keeps the view in the thread when the App asks for fullscreen on its own', async () => {
    const move = jest.fn();
    const { bridge } = mount({ inPane: false, move });
    await flush();
    await expect(bridge.onrequestdisplaymode?.({ mode: 'fullscreen' }, extra())).resolves.toEqual({
      mode: 'inline',
    });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(move).not.toHaveBeenCalled();
  });

  it('refuses a focus the App gave itself, without activation', async () => {
    const move = jest.fn();
    const { bridge, iframe } = mount({ inPane: false, move });
    await flush();
    focusFrame(iframe);
    await expect(bridge.onrequestdisplaymode?.({ mode: 'fullscreen' }, extra())).resolves.toEqual({
      mode: 'inline',
    });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(move).not.toHaveBeenCalled();
  });

  it('keeps a view that cannot move inline, and answers so', async () => {
    const { bridge, iframe } = mount(undefined);
    clickIn(iframe);
    await flush();
    expect(bridge.hostContext.availableDisplayModes).toEqual(['inline']);
    await expect(bridge.onrequestdisplaymode?.({ mode: 'fullscreen' }, extra())).resolves.toEqual({
      mode: 'inline',
    });
  });

  it('runs a pane view in fullscreen with the pane height, and tells the App once it is up', async () => {
    const { bridge } = mount({ inPane: true, move: jest.fn() }, { width: 700, height: 900 });
    await flush();
    expect(bridge.hostContext.displayMode).toBe('fullscreen');
    expect(bridge.hostContext.containerDimensions).toEqual({ width: 700, height: 900 });

    act(() => bridge.emit('initialized'));

    expect(bridge.sentChanges).toEqual([{ displayMode: 'fullscreen' }]);
  });

  it('brings a pane view back to the thread when the App asks for inline', async () => {
    const move = jest.fn();
    const { bridge } = mount({ inPane: true, move });
    await flush();
    await expect(bridge.onrequestdisplaymode?.({ mode: 'inline' }, extra())).resolves.toEqual({
      mode: 'inline',
    });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(move).toHaveBeenCalledTimes(1);
  });
});
