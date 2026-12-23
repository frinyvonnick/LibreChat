import React from 'react';
import { RecoilRoot } from 'recoil';
import { act, render, screen } from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import type { TStartupConfig, UIResource } from 'librechat-data-provider';
import type { Artifact } from '~/common';
import { MCP_APP_ARTIFACT_ID, MCP_APP_ARTIFACT_TYPE } from '../mcpAppArtifact';
import { MCPAppsPolicyProvider } from '~/Providers/MCPAppsPolicyContext';
import { MCPAppPanelProvider, useMCPAppPanel } from '../mcpAppPanel';
import MCPAppPanelFrame from '../MCPAppPanelFrame';

/**
 * Fork (snotra): an App moved from a live thread keeps its live actions in the pane (tool calls,
 * resource reads); one moved from a read-only view (a share) stays read-only there.
 */

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('../Bridge', () => ({
  __esModule: true,
  default: function Bridge() {
    const { useIsMessagesViewReadOnly } = jest.requireActual('~/Providers/MessagesViewContext');
    return <p data-testid="bridge">{useIsMessagesViewReadOnly() ? 'read-only' : 'live'}</p>;
  },
}));
jest.mock('~/Providers/MessagesViewContext', () => {
  const actual = jest.requireActual('~/Providers/MessagesViewContext');
  const ReactActual = jest.requireActual('react');
  return {
    ...actual,
    /** Stands for the live view of the conversation, which needs the chat context. */
    MessagesViewProvider: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement(
        actual.MessagesViewContext.Provider,
        { value: { readOnly: false } },
        children,
      ),
  };
});

const resource: UIResource = {
  resourceId: 'r1',
  uri: 'ui://canvas/page.html',
  mimeType: 'text/html;profile=mcp-app',
  toolName: 'deploy_canvas',
  serverName: 'canvas-drop',
  text: '<p>shell</p>',
};
const artifact = {
  id: MCP_APP_ARTIFACT_ID,
  type: MCP_APP_ARTIFACT_TYPE,
  title: 'deploy_canvas',
  content: JSON.stringify({ appKey: 'k1' }),
} as Artifact;

let panel: ReturnType<typeof useMCPAppPanel> = null;
function Capture() {
  panel = useMCPAppPanel();
  return null;
}

function renderPane() {
  const config = { mcpApps: { enabled: true, legacyHtmlEnabled: true } } as TStartupConfig;
  render(
    <JotaiProvider store={createStore()}>
      <RecoilRoot>
        <MCPAppsPolicyProvider startupConfig={config} ready userId="user-1">
          <MCPAppPanelProvider>
            <Capture />
            <MCPAppPanelFrame artifact={artifact} />
          </MCPAppPanelProvider>
        </MCPAppsPolicyProvider>
      </RecoilRoot>
    </JotaiProvider>,
  );
}

describe('the pane App and the live view', () => {
  it('runs live when it left a live thread', async () => {
    renderPane();
    act(() => panel?.show('k1', resource, true));
    expect(await screen.findByTestId('bridge')).toHaveTextContent('live');
  });

  it('stays read-only when it left a read-only view, or nobody said', async () => {
    renderPane();
    act(() => panel?.show('k1', resource));
    expect(await screen.findByTestId('bridge')).toHaveTextContent('read-only');
  });

  it('keeps the live state of the App a page link finds', () => {
    renderPane();
    act(() => panel?.registerPage('http://essai.pages.localhost:8795/', 'k1', resource, true));
    expect(panel?.findPage('http://essai.pages.localhost:8795/x')).toMatchObject({
      appKey: 'k1',
      interactive: true,
    });
  });
});
