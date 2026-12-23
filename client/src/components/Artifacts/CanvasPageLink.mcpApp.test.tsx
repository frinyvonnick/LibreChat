import React from 'react';
import { RecoilRoot } from 'recoil';
import { fireEvent, render, screen } from '@testing-library/react';
import { useMCPAppPanel } from '~/components/MCPUIResource/mcpAppPanel';
import { CanvasPageAnchor } from './CanvasPageLink';

/** Fork (snotra): the reply link reopens the canvas-drop MCP App that shows its page. */

const mockPost = jest.fn();
jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  apiBaseUrl: () => '',
  request: { post: (...args: unknown[]) => mockPost(...args) },
}));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('./useCanvasDropPageBaseHost', () => () => 'yvonnickfrin.page');
jest.mock('~/components/MCPUIResource/mcpAppPanel', () => ({ useMCPAppPanel: jest.fn() }));
jest.mock('librechat-data-provider/react-query', () => ({
  useReinitializeMCPServerMutation: () => ({ mutateAsync: jest.fn() }),
}));
const mockOpen = jest.fn();
jest.mock('~/Providers/MessagePartsHostContext', () => ({
  useMessagePartsHost: () => ({
    useMessage: () => ({ messageId: 'm1' }),
    useArtifactPanel: () => ({ register: jest.fn(), open: mockOpen }),
  }),
}));

const mockUsePanel = useMCPAppPanel as jest.MockedFunction<typeof useMCPAppPanel>;
const PAGE = 'https://essai.yvonnickfrin.page/';
const resource = { resourceId: 'r', uri: 'ui://canvas/page.html', serverName: 'canvas-drop' };

function renderLink() {
  render(
    <RecoilRoot>
      <CanvasPageAnchor href={PAGE}>{'ma page'}</CanvasPageAnchor>
    </RecoilRoot>,
  );
}

describe('CanvasPageAnchor with a canvas-drop MCP App', () => {
  const post = mockPost;

  beforeEach(() => {
    post.mockReset();
    mockOpen.mockReset();
  });

  it('reopens the App that shows the page, without asking the server', () => {
    const show = jest.fn();
    const findPage = jest.fn(() => ({ appKey: 'k1', resource, interactive: true }));
    mockUsePanel.mockReturnValue({ findPage, show } as never);
    renderLink();
    fireEvent.click(screen.getByRole('button', { name: 'ma page' }));
    expect(findPage).toHaveBeenCalledWith(PAGE);
    expect(show).toHaveBeenCalledWith('k1', resource, true);
    expect(post).not.toHaveBeenCalled();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('keeps the page frame path when no App shows the page', () => {
    const show = jest.fn();
    mockUsePanel.mockReturnValue({ findPage: () => null, show } as never);
    post.mockResolvedValue({} as never);
    renderLink();
    fireEvent.click(screen.getByRole('button', { name: 'ma page' }));
    expect(show).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
