import React from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { render, screen } from '@testing-library/react';
import type { SandpackPreviewRef } from '@codesandbox/sandpack-react/unstyled';
import type { Artifact } from '~/common';
import { CANVAS_PAGE_ARTIFACT_TYPE } from './canvasDropTools';
import ArtifactTabs from './ArtifactTabs';

const mockSandbox = jest.fn(() => null);

jest.mock('./SandboxArtifactTabs', () => ({
  __esModule: true,
  default: () => mockSandbox(),
}));

jest.mock('./CanvasPageFrame', () => ({
  __esModule: true,
  default: ({ artifact }: { artifact: Artifact }) => (
    <div data-testid="canvas-page-frame" data-artifact-id={artifact.id} />
  ),
}));

jest.mock('./ArtifactCodeEditor', () => ({ ArtifactCodeEditor: () => null }));
jest.mock('~/components/Messages/Content/Mermaid/Mermaid', () => ({ MermaidRenderer: () => null }));
jest.mock('~/Providers/EditorContext', () => ({ useArtifactCode: () => undefined }));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

const previewRef: React.MutableRefObject<SandpackPreviewRef> = { current: Object.create(null) };

const canvasPage: Artifact = {
  id: 'canvas-page-cnv_1',
  type: CANVAS_PAGE_ARTIFACT_TYPE,
  title: 'ma-page',
  content: JSON.stringify({ canvasId: 'cnv_1', url: 'https://ma-page.yvonnickfrin.page/' }),
  lastUpdateTime: 0,
};

/** Fork (snotra) L2: a canvas-drop page gets the plain frame, never Sandpack nor a code tab. */
describe('ArtifactTabs with a canvas-drop page', () => {
  it.each(['preview', 'code'])('renders the page frame on the %s tab', (tab) => {
    render(
      <Tabs.Root value={tab}>
        <ArtifactTabs artifact={canvasPage} previewRef={previewRef} />
      </Tabs.Root>,
    );

    expect(screen.getByTestId('canvas-page-frame')).toHaveAttribute(
      'data-artifact-id',
      'canvas-page-cnv_1',
    );
    expect(mockSandbox).not.toHaveBeenCalled();
  });
});
