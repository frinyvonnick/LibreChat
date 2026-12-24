import React from 'react';
import { Tools } from 'librechat-data-provider';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot, useRecoilValue, useResetRecoilState, useSetRecoilState } from 'recoil';
import type { TAttachment, TStartupConfig, UIResource } from 'librechat-data-provider';
import type { MCPAppSurface } from '~/snotra/mcpAppDisplay';
import type { MCPAppFrameState } from '~/hooks/MCP';
import type { Artifact } from '~/common';
import { MCPAppPanelProvider, RETURNING_APP_MAX_AGE_MS, useMCPAppPanel } from '../mcpAppPanel';
import { MCP_APP_ARTIFACT_ID, MCP_APP_ARTIFACT_TYPE } from '../mcpAppArtifact';
import { MCPAppsPolicyProvider } from '~/Providers/MCPAppsPolicyContext';
import { undockedArtifacts } from '~/components/Artifacts/state';
import { MCPAppSurfaceContext } from '~/snotra/mcpAppDisplay';
import { useAppBridge } from '~/hooks/MCP/useAppBridge';
import MCPAppPanelFrame from '../MCPAppPanelFrame';
import { MCPAppViews } from '../MCPAppViews';
import { useMCPAppFrame } from '~/hooks/MCP';
import store from '~/store';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<number, string>) =>
    values ? `${key} ${values[0]} (${values[1]})` : key,
}));

jest.mock('~/hooks/MCP', () => ({ useMCPAppFrame: jest.fn() }));
jest.mock('~/hooks/MCP/useAppBridge', () => ({ useAppBridge: jest.fn() }));

const mockUseAppBridge = useAppBridge as jest.MockedFunction<typeof useAppBridge>;
const mockUseMCPAppFrame = useMCPAppFrame as jest.MockedFunction<typeof useMCPAppFrame>;

function app(toolName: string): UIResource {
  return {
    resourceId: `resource-${toolName}`,
    uri: `ui://demo/${toolName}`,
    mimeType: 'text/html;profile=mcp-app',
    toolName,
    serverName: 'demo',
    text: `<p>${toolName}</p>`,
  };
}

function makeFrameState(resource: UIResource): MCPAppFrameState {
  const { buildAppToolResult } = jest.requireActual('~/utils/mcpApps');
  return {
    iframeRef: { current: null },
    status: 'ready',
    kind: 'app',
    height: 320,
    attempt: 0,
    canRetry: false,
    sandboxUrl: 'http://sandbox.localhost:3081/api/mcp/sandbox',
    inlineHtml: resource.text,
    toolArgs: undefined,
    toolResult: buildAppToolResult(resource),
    active: true,
    onSizeChanged: jest.fn(),
    onLoaded: jest.fn(),
    onTeardown: jest.fn(),
    onFailed: jest.fn(),
    onRetry: jest.fn(),
  };
}

function attachment(toolCallId: string, resources: UIResource[]): TAttachment {
  return {
    type: Tools.ui_resources,
    toolCallId,
    agentId: 'agent',
    stepId: 'step',
    [Tools.ui_resources]: resources,
  } as unknown as TAttachment;
}

/** Stands for the artifacts pane: it shows the focused artifact while the pane is visible. */
function Pane() {
  const visible = useRecoilValue(store.artifactsVisibility);
  const currentId = useRecoilValue(store.currentArtifactId);
  const artifacts = useRecoilValue(store.artifactsState);
  const resetCurrent = useResetRecoilState(store.currentArtifactId);
  const setVisible = useSetRecoilState(store.artifactsVisibility);
  const current = currentId != null ? artifacts?.[currentId] : undefined;
  if (!visible || current == null) {
    return null;
  }
  return (
    <section data-testid="pane" data-type={current.type}>
      <button
        type="button"
        aria-label="close pane"
        onClick={() => {
          resetCurrent();
          setVisible(false);
        }}
      />
      <MCPAppPanelFrame artifact={current} />
    </section>
  );
}

const frames = (root: ParentNode | null) =>
  root?.querySelectorAll('iframe[data-sandbox-url]') ?? [];

function renderHost({
  attachments,
  maxActiveViews,
  jotaiStore = createStore(),
  withPanel = true,
}: {
  attachments: TAttachment[];
  maxActiveViews?: number;
  jotaiStore?: ReturnType<typeof createStore>;
  withPanel?: boolean;
}) {
  const config = {
    mcpApps: { enabled: true, legacyHtmlEnabled: true, maxActiveViews },
  } as TStartupConfig;
  const views = (
    <div data-testid="thread">
      <MCPAppViews attachments={attachments} />
    </div>
  );
  return render(
    <JotaiProvider store={jotaiStore}>
      <RecoilRoot>
        <MCPAppsPolicyProvider startupConfig={config} ready userId="user-1">
          {withPanel ? (
            <MCPAppPanelProvider>
              {views}
              <Pane />
            </MCPAppPanelProvider>
          ) : (
            views
          )}
        </MCPAppsPolicyProvider>
      </RecoilRoot>
    </JotaiProvider>,
  );
}

const openInPanel = (name: string) =>
  fireEvent.click(
    screen.getByRole('button', { name: new RegExp(`com_ui_mcp_app_open_in_panel_named ${name}`) }),
  );

/** Fork (snotra): an MCP App of the thread moves to the artifacts pane, one at a time. */
describe('MCP App in the artifacts pane', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseMCPAppFrame.mockImplementation((resource) => makeFrameState(resource as UIResource));
  });

  it('moves the app to the pane and leaves a card in the thread, with one live frame', async () => {
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])] });

    openInPanel('show_diff');

    const pane = await screen.findByTestId('pane');
    expect(pane).toHaveAttribute('data-type', MCP_APP_ARTIFACT_TYPE);
    await waitFor(() => expect(frames(pane)).toHaveLength(1));
    const thread = screen.getByTestId('thread');
    expect(frames(thread)).toHaveLength(0);
    expect(thread).toHaveTextContent('com_ui_mcp_app_in_panel');
    expect(
      screen.getByRole('button', { name: /com_ui_mcp_app_back_to_thread_named show_diff/ }),
    ).toBeInTheDocument();
  });

  it('keeps the bridge of the app in the pane: its resource, result and user', async () => {
    const resource = app('show_diff');
    renderHost({ attachments: [attachment('call-1', [resource])] });

    openInPanel('show_diff');

    await waitFor(() => expect(mockUseAppBridge).toHaveBeenCalled());
    const options = mockUseAppBridge.mock.calls[mockUseAppBridge.mock.calls.length - 1][0];
    expect(options.resource).toBe(resource);
    expect(options.userId).toBe('user-1');
    expect(options.toolResult).toEqual(makeFrameState(resource).toolResult);
  });

  it('moves an app that is already open in the thread without keeping its thread frame', async () => {
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])] });
    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named show_diff/ }));
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));

    openInPanel('show_diff');

    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
    expect(frames(screen.getByTestId('thread'))).toHaveLength(0);
  });

  it('shows one app at a time: a second one takes the pane and the first card comes back', async () => {
    renderHost({
      attachments: [attachment('call-1', [app('first')]), attachment('call-2', [app('second')])],
    });

    openInPanel('first');
    await screen.findByTestId('pane');
    openInPanel('second');

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /com_ui_mcp_app_back_to_thread_named second/ }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('button', { name: /com_ui_mcp_app_back_to_thread_named first/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /com_ui_mcp_app_open_in_panel_named first/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
  });

  it('gives the app back to the thread, closed, when the pane closes', async () => {
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])] });
    openInPanel('show_diff');
    await screen.findByTestId('pane');

    fireEvent.click(screen.getByRole('button', { name: 'close pane' }));

    expect(screen.queryByTestId('pane')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /com_ui_mcp_app_open_named show_diff/ }),
    ).toBeInTheDocument();
    expect(frames(document.body)).toHaveLength(0);
  });

  it('brings the app back into the thread, open, from its card', async () => {
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])] });
    openInPanel('show_diff');
    await screen.findByTestId('pane');

    fireEvent.click(
      screen.getByRole('button', { name: /com_ui_mcp_app_back_to_thread_named show_diff/ }),
    );

    expect(screen.queryByTestId('pane')).not.toBeInTheDocument();
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));
  });

  it('counts the app in the pane against the open-view limit', async () => {
    renderHost({
      attachments: [attachment('call-1', [app('first')]), attachment('call-2', [app('second')])],
      maxActiveViews: 1,
    });
    openInPanel('first');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named second/ }));

    expect(screen.getByRole('alert')).toHaveTextContent('com_ui_mcp_app_at_capacity');
    expect(frames(screen.getByTestId('thread'))).toHaveLength(0);
  });

  it('offers no pane button where no pane host is mounted', () => {
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])], withPanel: false });

    expect(
      screen.getByRole('button', { name: /com_ui_mcp_app_open_named show_diff/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /com_ui_mcp_app_open_in_panel_named/ }),
    ).not.toBeInTheDocument();
  });

  it('asks to dock the pane instead of mounting the app in an undocked window', async () => {
    const jotaiStore = createStore();
    renderHost({ attachments: [attachment('call-1', [app('show_diff')])], jotaiStore });
    openInPanel('show_diff');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));

    act(() =>
      jotaiStore.set(undockedArtifacts, {
        window: window,
        root: document.createElement('div'),
      }),
    );

    expect(screen.getByTestId('pane')).toHaveTextContent('com_ui_mcp_app_panel_undocked');
    expect(frames(screen.getByTestId('pane'))).toHaveLength(0);
  });
});

/** Fork (snotra): the surface each view gives its bridge, which `ui/request-display-mode` uses. */
let surfaces: MCPAppSurface[] = [];
const lastSurface = () => surfaces[surfaces.length - 1];

describe('MCP App display modes: the pane is fullscreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    surfaces = [];
    mockUseMCPAppFrame.mockImplementation((resource) => makeFrameState(resource as UIResource));
    mockUseAppBridge.mockImplementation(() => {
      surfaces.push(React.useContext(MCPAppSurfaceContext));
    });
  });

  afterEach(() => {
    mockUseAppBridge.mockReset();
  });

  it('moves a thread app that asks for fullscreen to the pane', async () => {
    renderHost({ attachments: [attachment('call-1', [app('create_view')])] });
    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named create_view/ }));
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));
    const surface = lastSurface();
    expect(surface?.inPane).toBe(false);

    act(() => surface?.move?.());

    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
    expect(frames(screen.getByTestId('thread'))).toHaveLength(0);
    expect(lastSurface()?.inPane).toBe(true);
  });

  it('brings a pane app that asks for inline back into the thread, open', async () => {
    renderHost({ attachments: [attachment('call-1', [app('create_view')])] });
    openInPanel('create_view');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));

    act(() => lastSurface()?.move?.());

    expect(screen.queryByTestId('pane')).not.toBeInTheDocument();
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));
    expect(lastSurface()?.inPane).toBe(false);
  });

  it('lets an app that came back from the pane go fullscreen again', async () => {
    renderHost({ attachments: [attachment('call-1', [app('create_view')])] });
    openInPanel('create_view');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
    act(() => lastSurface()?.move?.());
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));

    expect(lastSurface()?.move).toEqual(expect.any(Function));
  });

  it('gives no way out to a thread app of a server whose pane the person closed', async () => {
    renderHost({ attachments: [attachment('call-1', [app('create_view')])] });
    openInPanel('create_view');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'close pane' }));
    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named create_view/ }));
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));

    expect(lastSurface()).toEqual({ inPane: false });

    openInPanel('create_view');
    await waitFor(() => expect(frames(screen.getByTestId('pane'))).toHaveLength(1));
    act(() => lastSurface()?.move?.());
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));
    expect(lastSurface()?.move).toEqual(expect.any(Function));
  });

  it('forgets an app on its way back when no card of the thread takes it', async () => {
    jest.useFakeTimers();
    const hostStore = createStore();
    const probe = { panel: null as ReturnType<typeof useMCPAppPanel> };
    function Probe() {
      probe.panel = useMCPAppPanel();
      return null;
    }
    render(
      <JotaiProvider store={hostStore}>
        <RecoilRoot>
          <MCPAppPanelProvider>
            <Probe />
          </MCPAppPanelProvider>
        </RecoilRoot>
      </JotaiProvider>,
    );
    act(() => probe.panel?.show('gone', app('create_view')));
    act(() => probe.panel?.bringBack());
    expect(probe.panel?.returningKey).toBe('gone');

    act(() => {
      jest.advanceTimersByTime(RETURNING_APP_MAX_AGE_MS + 1);
    });

    expect(probe.panel?.returningKey).toBeNull();
    jest.useRealTimers();
  });

  it('gives a thread app nowhere to go where no pane host is mounted', async () => {
    renderHost({ attachments: [attachment('call-1', [app('create_view')])], withPanel: false });
    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named create_view/ }));
    await waitFor(() => expect(mockUseAppBridge).toHaveBeenCalled());
    expect(lastSurface()).toEqual({ inPane: false });
  });

  it('draws a thread app across the conversation, whatever width the app reports', async () => {
    mockUseMCPAppFrame.mockImplementation((resource) => ({
      ...makeFrameState(resource as UIResource),
      width: 510,
    }));
    renderHost({ attachments: [attachment('call-1', [app('create_view')])] });
    fireEvent.click(screen.getByRole('button', { name: /com_ui_mcp_app_open_named create_view/ }));
    await waitFor(() => expect(frames(screen.getByTestId('thread'))).toHaveLength(1));

    const box = frames(screen.getByTestId('thread'))[0].parentElement as HTMLElement;
    expect(box.style.width).toBe('');
    expect(box).toHaveClass('w-full');
  });
});

describe('MCPAppPanelFrame', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseMCPAppFrame.mockImplementation((resource) => makeFrameState(resource as UIResource));
  });

  it('mounts nothing for an app artifact that no thread card handed over', () => {
    const declared: Artifact = {
      id: MCP_APP_ARTIFACT_ID,
      type: MCP_APP_ARTIFACT_TYPE,
      title: 'show_diff',
      content: JSON.stringify({ appKey: 'forged' }),
      lastUpdateTime: 0,
    };
    const view = render(
      <JotaiProvider store={createStore()}>
        <RecoilRoot>
          <MCPAppsPolicyProvider
            startupConfig={
              { mcpApps: { enabled: true, legacyHtmlEnabled: true } } as TStartupConfig
            }
            ready
            userId="user-1"
          >
            <MCPAppPanelProvider>
              <MCPAppPanelFrame artifact={declared} />
            </MCPAppPanelProvider>
          </MCPAppsPolicyProvider>
        </RecoilRoot>
      </JotaiProvider>,
    );

    expect(frames(view.container)).toHaveLength(0);
    expect(mockUseMCPAppFrame).not.toHaveBeenCalled();
  });
});
