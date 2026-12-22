import React from 'react';
import { RecoilRoot } from 'recoil';
import { getDefaultStore } from 'jotai';
import { act, render, screen } from '@testing-library/react';
import { undockedArtifacts } from './state';
import Artifacts from './Artifacts';

jest.mock('@librechat/chat/components', () => ({
  ...jest.requireActual('@librechat/chat/components'),
  CopyButton: () => null,
}));

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useMediaQuery: () => false,
}));

jest.mock('~/Providers', () => ({
  useMutationState: () => ({ isMutating: false }),
  useShareContext: () => ({ isSharedConvo: false }),
  useArtifactsContext: () => ({ canUndock: true }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useFocusTrap: () => undefined,
}));

jest.mock('~/hooks/Artifacts/useArtifacts', () => ({
  __esModule: true,
  default: () => ({
    activeTab: 'preview',
    setActiveTab: jest.fn(),
    currentIndex: 0,
    currentArtifact: {
      id: 'snotra-mcp-app',
      type: 'application/vnd.snotra.mcp-app',
      title: 'show_diff',
      content: JSON.stringify({ appKey: 'key' }),
      lastUpdateTime: 1,
    },
    orderedArtifactIds: ['snotra-mcp-app'],
    setCurrentArtifactId: jest.fn(),
  }),
}));

jest.mock('./ArtifactTabs', () => ({
  __esModule: true,
  default: () => <div data-testid="artifact-content" />,
}));
jest.mock('./ArtifactVersion', () => ({ __esModule: true, default: () => null }));
jest.mock('./DownloadArtifact', () => ({ __esModule: true, default: () => null }));
jest.mock('./Mermaid/Export', () => ({ __esModule: true, default: () => null }));

/**
 * Fork (snotra): the App Bridge listens on the main window only, so an MCP App in the pane
 * cannot run in an undocked window; the pane does not offer to undock it.
 */
describe('Artifacts pane showing an MCP App', () => {
  const jotaiStore = getDefaultStore();

  afterEach(() => {
    act(() => jotaiStore.set(undockedArtifacts, null));
  });

  it('offers no undock action', async () => {
    render(
      <RecoilRoot>
        <Artifacts />
      </RecoilRoot>,
    );

    await screen.findByTestId('artifact-content');
    expect(
      screen.queryByRole('button', { name: 'com_ui_undock_artifacts' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the dock action when the pane is already undocked', async () => {
    const detached = {
      focus: jest.fn(),
      closed: false,
      document: document.implementation.createHTMLDocument(''),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      close: jest.fn(),
    } as unknown as Window;
    act(() =>
      jotaiStore.set(undockedArtifacts, { window: detached, root: document.createElement('div') }),
    );

    render(
      <RecoilRoot>
        <Artifacts />
      </RecoilRoot>,
    );

    expect(
      await screen.findByRole('button', { name: 'com_ui_dock_artifacts' }),
    ).toBeInTheDocument();
  });
});
