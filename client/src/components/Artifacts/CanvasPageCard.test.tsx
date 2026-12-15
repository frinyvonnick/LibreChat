import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { render, screen, fireEvent } from '@testing-library/react';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { Artifact } from '~/common';
import { CANVAS_PAGE_ARTIFACT_TYPE, canvasPageArtifactId } from './canvasDropTools';
import { MessageContext } from '~/Providers/MessageContext';
import CanvasPageCard from './CanvasPageCard';
import '~/Providers/MessagePartsHostContext';
import store from '~/store';

const mockStartupConfig = jest.fn(() => ({}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartupConfig() }),
}));

jest.mock('~/hooks', () => ({
  useLocalize:
    () =>
    (key: string): string =>
      key,
}));

const PAGE_URL = 'https://ma-page.yvonnickfrin.page/';
const deployCall = {
  name: 'deploy_canvas_mcp_canvas-drop',
  args: JSON.stringify({ id: 'cnv_1', files: [] }),
  output: JSON.stringify({ versionId: 'v2', url: PAGE_URL }),
};

interface Snapshot {
  visibility: boolean;
  currentArtifactId: string | null;
  artifacts: Record<string, Artifact | undefined>;
}

const Probe = ({ onSnapshot }: { onSnapshot: (snapshot: Snapshot) => void }) => {
  const visibility = useRecoilValue(store.artifactsVisibility);
  const currentArtifactId = useRecoilValue(store.currentArtifactId);
  const artifacts = useRecoilValue(store.artifactsState);
  React.useEffect(() => {
    onSnapshot({ visibility, currentArtifactId, artifacts: artifacts ?? {} });
  });
  return null;
};

function renderCard(ui: React.ReactElement, { streaming }: { streaming: boolean }) {
  let snapshot: Snapshot = { visibility: false, currentArtifactId: null, artifacts: {} };
  render(
    <RecoilRoot
      initializeState={() => {
        getDefaultStore().set(isSubmittingFamily(0), streaming);
      }}
    >
      <Probe
        onSnapshot={(next) => {
          snapshot = next;
        }}
      />
      <MessageContext.Provider
        value={{ messageId: 'response-1', isExpanded: true, isSubmitting: streaming }}
      >
        {ui}
      </MessageContext.Provider>
    </RecoilRoot>,
  );
  return () => snapshot;
}

afterEach(() => {
  resetSubmitting(getDefaultStore());
});

describe('CanvasPageCard', () => {
  it('registers the page without any token and opens the panel during the reply', () => {
    const getSnapshot = renderCard(<CanvasPageCard {...deployCall} />, { streaming: true });

    const artifactId = canvasPageArtifactId('cnv_1');
    const artifact = getSnapshot().artifacts[artifactId];
    expect(artifact?.type).toBe(CANVAS_PAGE_ARTIFACT_TYPE);
    expect(JSON.parse(artifact?.content ?? '')).toEqual({ canvasId: 'cnv_1', url: PAGE_URL });
    expect(getSnapshot().currentArtifactId).toBe(artifactId);
    expect(getSnapshot().visibility).toBe(true);
  });

  /** Fork (snotra): the page host comes from the startup config, `yvonnickfrin.page` by default. */
  it('keeps the page address of the canvas-drop host the server configured', () => {
    mockStartupConfig.mockReturnValueOnce({ canvasDropPageBaseHost: 'cd.localhost' });
    const url = 'https://ma-page.cd.localhost/';
    const getSnapshot = renderCard(
      <CanvasPageCard {...deployCall} output={JSON.stringify({ versionId: 'v2', url })} />,
      { streaming: true },
    );

    const artifact = getSnapshot().artifacts[canvasPageArtifactId('cnv_1')];
    expect(JSON.parse(artifact?.content ?? '')).toEqual({ canvasId: 'cnv_1', url });
    expect(artifact?.title).toBe('ma-page');
  });

  it('drops a page address outside the configured host', () => {
    const getSnapshot = renderCard(
      <CanvasPageCard
        {...deployCall}
        output={JSON.stringify({ versionId: 'v2', url: 'https://ma-page.cd.localhost/' })}
      />,
      { streaming: true },
    );

    const artifact = getSnapshot().artifacts[canvasPageArtifactId('cnv_1')];
    expect(JSON.parse(artifact?.content ?? '')).toEqual({ canvasId: 'cnv_1', url: null });
  });

  it('waits for a click when the conversation is read again', () => {
    const getSnapshot = renderCard(<CanvasPageCard {...deployCall} />, { streaming: false });

    expect(getSnapshot().currentArtifactId).toBeNull();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(getSnapshot().currentArtifactId).toBe(canvasPageArtifactId('cnv_1'));
    expect(getSnapshot().visibility).toBe(true);
  });

  it('only draws a card to click for create_canvas, even during the reply', () => {
    const getSnapshot = renderCard(
      <CanvasPageCard
        name="create_canvas_mcp_canvas-drop"
        args={JSON.stringify({ title: 'Ma page' })}
        output={JSON.stringify({ id: 'cnv_new', url: PAGE_URL })}
      />,
      { streaming: true },
    );

    expect(getSnapshot().artifacts[canvasPageArtifactId('cnv_new')]).toBeDefined();
    expect(getSnapshot().currentArtifactId).toBeNull();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(getSnapshot().currentArtifactId).toBe(canvasPageArtifactId('cnv_new'));
  });

  it('draws nothing for a failed call', () => {
    const getSnapshot = renderCard(
      <CanvasPageCard {...deployCall} output="Error: CONFLICT: the canvas changed" />,
      { streaming: true },
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(getSnapshot().artifacts).toEqual({});
  });

  it('draws one card per page when two calls publish the same page', () => {
    renderCard(
      <>
        <CanvasPageCard {...deployCall} />
        <CanvasPageCard {...deployCall} name="publish_changes_mcp_canvas-drop" />
      </>,
      { streaming: false },
    );

    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
