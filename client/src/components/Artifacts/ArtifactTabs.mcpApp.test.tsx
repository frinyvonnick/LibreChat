import React from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { render, screen } from '@testing-library/react';
import type { SandpackPreviewRef } from '@codesandbox/sandpack-react/unstyled';
import type { Artifact } from '~/common';
import {
  MCP_APP_ARTIFACT_ID,
  MCP_APP_ARTIFACT_TYPE,
} from '~/components/MCPUIResource/mcpAppArtifact';
import { isPreviewOnlyArtifact } from '~/utils/artifacts';
import ArtifactTabs from './ArtifactTabs';

const mockSandbox = jest.fn(() => null);

jest.mock('./SandboxArtifactTabs', () => ({
  __esModule: true,
  default: () => mockSandbox(),
}));

jest.mock('~/components/MCPUIResource/MCPAppPanelFrame', () => ({
  __esModule: true,
  default: ({ artifact }: { artifact: Artifact }) => (
    <div data-testid="mcp-app-panel-frame" data-artifact-id={artifact.id} />
  ),
}));

jest.mock('./ArtifactCodeEditor', () => ({ ArtifactCodeEditor: () => null }));
jest.mock('~/components/Messages/Content/Mermaid/Mermaid', () => ({ MermaidRenderer: () => null }));
jest.mock('~/Providers/EditorContext', () => ({ useArtifactCode: () => undefined }));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

const previewRef: React.MutableRefObject<SandpackPreviewRef> = { current: Object.create(null) };

const mcpApp: Artifact = {
  id: MCP_APP_ARTIFACT_ID,
  type: MCP_APP_ARTIFACT_TYPE,
  title: 'show_diff',
  content: JSON.stringify({ appKey: 'key' }),
  lastUpdateTime: 0,
};

/** Fork (snotra): an MCP App moved to the pane gets its own frame, never Sandpack nor a code tab. */
describe('ArtifactTabs with an MCP App', () => {
  it.each(['preview', 'code'])('renders the app frame on the %s tab', (tab) => {
    render(
      <Tabs.Root value={tab}>
        <ArtifactTabs artifact={mcpApp} previewRef={previewRef} />
      </Tabs.Root>,
    );

    expect(screen.getByTestId('mcp-app-panel-frame')).toHaveAttribute(
      'data-artifact-id',
      MCP_APP_ARTIFACT_ID,
    );
    expect(mockSandbox).not.toHaveBeenCalled();
  });

  it('offers the preview only, never a code tab', () => {
    expect(isPreviewOnlyArtifact(MCP_APP_ARTIFACT_TYPE)).toBe(true);
  });
});
