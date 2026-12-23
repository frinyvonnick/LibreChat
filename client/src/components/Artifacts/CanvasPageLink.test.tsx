import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useMCPAppPanel } from '~/components/MCPUIResource/mcpAppPanel';
import { CanvasPageAnchor } from './CanvasPageLink';

/**
 * Fork (snotra): the link of a reply to a canvas-drop page reopens the MCP App that shows it; a
 * page no App of the conversation shows (a conversation older than the App) opens in a new tab.
 */

const mockFetch = jest.fn();
global.fetch = mockFetch as never;
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('./useCanvasDropPageBaseHost', () => () => 'yvonnickfrin.page');
jest.mock('~/components/MCPUIResource/mcpAppPanel', () => ({ useMCPAppPanel: jest.fn() }));
jest.mock('~/components/Chat/Messages/Content/MarkdownComponents', () => ({
  a: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const mockUsePanel = useMCPAppPanel as jest.MockedFunction<typeof useMCPAppPanel>;
const PAGE = 'https://essai.yvonnickfrin.page/';
const resource = { resourceId: 'r', uri: 'ui://canvas/page.html', serverName: 'canvas-drop' };

function renderLink() {
  render(<CanvasPageAnchor href={PAGE}>{'ma page'}</CanvasPageAnchor>);
  return screen.getByRole('link', { name: 'ma page' });
}

describe('CanvasPageAnchor', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('reopens the App that shows the page in the pane, instead of the tab', () => {
    const show = jest.fn();
    const findPage = jest.fn(() => ({ appKey: 'k1', resource, interactive: true }));
    mockUsePanel.mockReturnValue({ findPage, show } as never);
    const link = renderLink();
    const followed = fireEvent.click(link);
    expect(findPage).toHaveBeenCalledWith(PAGE);
    expect(show).toHaveBeenCalledWith('k1', resource, true);
    expect(followed).toBe(false);
  });

  it('opens a page no App of the conversation shows in a new tab, without asking the server', () => {
    const show = jest.fn();
    mockUsePanel.mockReturnValue({ findPage: () => null, show } as never);
    const link = renderLink();
    expect(link).toHaveAttribute('href', PAGE);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const followed = fireEvent.click(link);
    expect(followed).toBe(true);
    expect(show).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('opens the page in a new tab where no pane host is mounted', () => {
    mockUsePanel.mockReturnValue(null);
    const link = renderLink();
    expect(link).toHaveAttribute('target', '_blank');
    expect(fireEvent.click(link)).toBe(true);
  });

  it('keeps a plain link for another host', () => {
    mockUsePanel.mockReturnValue(null);
    render(<CanvasPageAnchor href="https://example.com/">{'ailleurs'}</CanvasPageAnchor>);
    expect(screen.getByRole('link', { name: 'ailleurs' })).toHaveAttribute(
      'href',
      'https://example.com/',
    );
    expect(screen.queryByRole('link', { name: /com_ui_canvas_page_open_tab/ })).toBeNull();
  });
});
