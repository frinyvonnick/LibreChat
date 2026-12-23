import React from 'react';
import { Tools } from 'librechat-data-provider';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot, useRecoilValue, useResetRecoilState, useSetRecoilState } from 'recoil';
import type { TAttachment, TStartupConfig, UIResource } from 'librechat-data-provider';
import type { MCPAppFrameState } from '~/hooks/MCP';
import { MCPAppPanelProvider, readPreferredDisplayMode, useMCPAppPanel } from '../mcpAppPanel';
import { MCPAppsPolicyProvider } from '~/Providers/MCPAppsPolicyContext';
import { MessageContext } from '~/Providers/MessageContext';
import { MCP_APP_ARTIFACT_TYPE } from '../mcpAppArtifact';
import { readMCPResource } from '~/utils/mcpApps';
import { MCPAppViews } from '../MCPAppViews';
import { useMCPAppFrame } from '~/hooks/MCP';
import store from '~/store';

/**
 * Fork (snotra): an App whose `ui://` resource asks `_meta.ui.preferredDisplayMode: "fullscreen"`
 * (Claude's key) moves to the pane on its own once, during the reply; closing the pane while it
 * shows an App of that server keeps that server's later Apps in the thread until the person opens
 * one again. An App naming the page it shows (`structuredContent.url`) can be found by that page.
 */

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<number, string>) =>
    values ? `${key} ${values[0]} (${values[1]})` : key,
}));
jest.mock('~/hooks/MCP', () => ({ useMCPAppFrame: jest.fn() }));
jest.mock('~/hooks/MCP/useAppBridge', () => ({ useAppBridge: jest.fn() }));
jest.mock('~/utils/mcpApps', () => ({
  ...jest.requireActual('~/utils/mcpApps'),
  readMCPResource: jest.fn(),
}));

const mockRead = readMCPResource as jest.MockedFunction<typeof readMCPResource>;
const mockUseMCPAppFrame = useMCPAppFrame as jest.MockedFunction<typeof useMCPAppFrame>;

const URI = 'ui://canvas/page.html';
const PAGE = 'http://essai.pages.localhost:8795/';

function app(toolName: string, extra: Partial<UIResource> = {}): UIResource {
  return {
    resourceId: `resource-${toolName}`,
    uri: URI,
    mimeType: 'text/html;profile=mcp-app',
    toolName,
    serverName: 'canvas-drop',
    serverBinding: 'binding',
    structuredContent: { url: PAGE, pageAccess: 'owner' },
    text: '<p>shell</p>',
    ...extra,
  };
}

function readResult(meta: Record<string, unknown> | undefined) {
  return {
    contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: '<p/>', _meta: meta }],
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
    </section>
  );
}

/** Stands for the reply link: it reopens the App that shows its page. */
function PageLink({ href }: { href: string }) {
  const panel = useMCPAppPanel();
  return (
    <button
      type="button"
      aria-label="page link"
      onClick={() => {
        const found = panel?.findPage(href);
        if (found != null) panel?.show(found.appKey, found.resource);
      }}
    />
  );
}

function Thread({
  attachments,
  isSubmitting,
}: {
  attachments: TAttachment[];
  isSubmitting: boolean;
}) {
  return (
    <MessageContext.Provider value={{ messageId: 'm1', isExpanded: true, isSubmitting }}>
      <div data-testid="thread">
        <MCPAppViews attachments={attachments} />
      </div>
    </MessageContext.Provider>
  );
}

function renderHost(threads: Array<{ attachments: TAttachment[]; isSubmitting: boolean }>) {
  const config = {
    mcpApps: { enabled: true, legacyHtmlEnabled: true },
    mcpAppDedicatedSandboxes: {
      'canvas-drop': 'https://canvas-drop-sandbox.example.com/api/mcp/sandbox',
    },
  } as unknown as TStartupConfig;
  const tree = (items: typeof threads) => (
    <JotaiProvider store={jotaiStore}>
      <RecoilRoot>
        <MCPAppsPolicyProvider startupConfig={config} ready userId="user-1">
          <MCPAppPanelProvider>
            {items.map((thread, index) => (
              <Thread key={index} {...thread} />
            ))}
            <PageLink href={PAGE} />
            <Pane />
          </MCPAppPanelProvider>
        </MCPAppsPolicyProvider>
      </RecoilRoot>
    </JotaiProvider>
  );
  const jotaiStore = createStore();
  const view = render(tree(threads));
  return { ...view, rerenderWith: (items: typeof threads) => view.rerender(tree(items)) };
}

const pane = () => screen.queryByTestId('pane');

beforeEach(() => {
  mockRead.mockReset();
  mockUseMCPAppFrame.mockImplementation(
    (resource) =>
      ({
        iframeRef: { current: null },
        status: 'ready',
        kind: 'app',
        height: 320,
        attempt: 0,
        canRetry: false,
        sandboxUrl: 'http://sandbox.localhost:3081/api/mcp/sandbox',
        inlineHtml: undefined,
        toolArgs: undefined,
        toolResult: undefined,
        active: true,
        resource,
        onSizeChanged: jest.fn(),
        onLoaded: jest.fn(),
        onTeardown: jest.fn(),
        onFailed: jest.fn(),
        onRetry: jest.fn(),
      }) as unknown as MCPAppFrameState,
  );
});

describe('readPreferredDisplayMode', () => {
  it('reads the preference of the matching ui:// content', () => {
    expect(
      readPreferredDisplayMode(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }), URI),
    ).toBe('fullscreen');
  });

  it('ignores another uri, a missing preference and a malformed result', () => {
    expect(
      readPreferredDisplayMode(
        readResult({ ui: { preferredDisplayMode: 'fullscreen' } }),
        'ui://x',
      ),
    ).toBeUndefined();
    expect(readPreferredDisplayMode(readResult(undefined), URI)).toBeUndefined();
    expect(readPreferredDisplayMode(null, URI)).toBeUndefined();
    expect(readPreferredDisplayMode({ contents: 'x' }, URI)).toBeUndefined();
  });
});

describe('opening on its own', () => {
  it('moves an App that asks for fullscreen to the pane once, during the reply', async () => {
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);
    renderHost([{ attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: true }]);
    await waitFor(() => expect(pane()).toHaveAttribute('data-type', MCP_APP_ARTIFACT_TYPE));
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockRead).toHaveBeenCalledWith('canvas-drop', 'binding', URI);
  });

  it('leaves an App in the thread when it asks for nothing', async () => {
    mockRead.mockResolvedValue(readResult(undefined) as never);
    renderHost([{ attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: true }]);
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1));
    expect(pane()).toBeNull();
  });

  it('never reads or moves an App of the history', async () => {
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);
    renderHost([{ attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: false }]);
    await act(async () => {});
    expect(mockRead).not.toHaveBeenCalled();
    expect(pane()).toBeNull();
  });

  it('never moves an App whose tool call failed', async () => {
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);
    renderHost([
      {
        attachments: [attachment('c1', [app('deploy_canvas', { isError: true })])],
        isSubmitting: true,
      },
    ]);
    await act(async () => {});
    expect(mockRead).not.toHaveBeenCalled();
    expect(pane()).toBeNull();
  });

  it('keeps the next Apps of a server in the thread once the person closed the pane on one', async () => {
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);
    const first = { attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: true };
    const host = renderHost([first]);
    await waitFor(() => expect(pane()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'close pane' }));
    expect(pane()).toBeNull();

    host.rerenderWith([
      { ...first, isSubmitting: false },
      { attachments: [attachment('c2', [app('publish_changes')])], isSubmitting: true },
    ]);
    await act(async () => {});
    expect(pane()).toBeNull();
  });
});

describe('opening on its own, by who the page belongs to (decision of 23/12)', () => {
  const fullscreen = () =>
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);

  it('opens a page shared with the person, like a page of their own', async () => {
    fullscreen();
    renderHost([
      {
        attachments: [
          attachment('c1', [
            app('get_canvas', { structuredContent: { url: PAGE, pageAccess: 'shared' } }),
          ]),
        ],
        isSubmitting: true,
      },
    ]);
    await waitFor(() => expect(pane()).toHaveAttribute('data-type', MCP_APP_ARTIFACT_TYPE));
  });

  it('leaves in the thread an App that does not say whose page it shows', async () => {
    fullscreen();
    renderHost([
      {
        attachments: [attachment('c1', [app('get_canvas', { structuredContent: { url: PAGE } })])],
        isSubmitting: true,
      },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pane()).toBeNull();
    expect(
      screen.getByTestId('thread').querySelector('[data-mcp-app-view="get_canvas"]'),
    ).not.toBeNull();
  });

  it('draws no App for a public or unknown page: the link card of the reply stays the way in', async () => {
    fullscreen();
    for (const pageAccess of ['public', 'unknown', null, 'weird', 1]) {
      const { unmount } = renderHost([
        {
          attachments: [
            attachment('c1', [app('get_canvas', { structuredContent: { url: PAGE, pageAccess } })]),
          ],
          isSubmitting: true,
        },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(pane()).toBeNull();
      expect(mockUseMCPAppFrame).not.toHaveBeenCalled();
      expect(screen.getByTestId('thread').querySelector('[data-mcp-app-view]')).toBeNull();
      unmount();
    }
    expect(mockRead).not.toHaveBeenCalled();
  });
});

describe('finding an App by the page it shows', () => {
  it('reopens the App in the pane from a link to its page, history included', async () => {
    renderHost([{ attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: false }]);
    expect(pane()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'page link' }));
    await waitFor(() => expect(pane()).toHaveAttribute('data-type', MCP_APP_ARTIFACT_TYPE));
    expect(screen.getByText('com_ui_mcp_app_in_panel')).toBeInTheDocument();
  });

  it('lets a link reopen the pane after the person closed it, and the server opens again', async () => {
    mockRead.mockResolvedValue(readResult({ ui: { preferredDisplayMode: 'fullscreen' } }) as never);
    const first = { attachments: [attachment('c1', [app('deploy_canvas')])], isSubmitting: true };
    const host = renderHost([first]);
    await waitFor(() => expect(pane()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'close pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'page link' }));
    await waitFor(() => expect(pane()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'close pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'page link' }));
    await waitFor(() => expect(pane()).not.toBeNull());

    host.rerenderWith([
      { ...first, isSubmitting: false },
      {
        attachments: [attachment('c2', [app('publish_changes', { resourceId: 'r2' })])],
        isSubmitting: true,
      },
    ]);
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2));
  });

  it('finds no App of a server without a sandbox host of its own, even naming the page', () => {
    renderHost([
      {
        attachments: [attachment('c1', [app('show_other', { serverName: 'autre-app' })])],
        isSubmitting: false,
      },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'page link' }));
    expect(pane()).toBeNull();
  });

  it('finds nothing for a page no App names', () => {
    renderHost([
      {
        attachments: [attachment('c1', [app('deploy_canvas', { structuredContent: {} })])],
        isSubmitting: false,
      },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'page link' }));
    expect(pane()).toBeNull();
  });
});
