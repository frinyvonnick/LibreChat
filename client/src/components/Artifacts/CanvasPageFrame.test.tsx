import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Artifact } from '~/common';
import { CANVAS_PAGE_ARTIFACT_TYPE } from './canvasDropTools';
import CanvasPageFrame from './CanvasPageFrame';

const mockPost = jest.fn();
const mockReinitialize = jest.fn();
const mockStartupConfig = jest.fn();

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: { post: (...args: unknown[]) => mockPost(...args) },
}));

jest.mock('librechat-data-provider/react-query', () => ({
  useReinitializeMCPServerMutation: () => ({ mutateAsync: mockReinitialize, isLoading: false }),
}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartupConfig() }),
}));

jest.mock('~/hooks', () => ({
  useLocalize:
    () =>
    (key: string): string =>
      key,
}));

const TOKEN = 'cdl1.eyJjIjoiYWJjIn0.c2lnbmF0dXJl';
const PAGE_URL = 'https://ma-page.yvonnickfrin.page/';
const embedUrl = (token = TOKEN) =>
  `https://ma-page.yvonnickfrin.page/.well-known/canvas-drop/embed?t=${token}`;

function artifact(url: string | null = PAGE_URL): Artifact {
  return {
    id: 'canvas-page-cnv_1',
    type: CANVAS_PAGE_ARTIFACT_TYPE,
    title: 'ma-page',
    content: JSON.stringify({ canvasId: 'cnv_1', url }),
    lastUpdateTime: 0,
  };
}

function failWith(code: string) {
  mockPost.mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { code } } });
}

beforeEach(() => {
  mockPost.mockReset();
  mockReinitialize.mockReset();
  mockStartupConfig.mockReset();
  mockStartupConfig.mockReturnValue({});
  mockPost.mockResolvedValue({
    embedUrl: embedUrl(),
    expiresAt: '2026-12-15T08:02:00.000Z',
    pageBaseHost: 'yvonnickfrin.page',
  });
});

describe('CanvasPageFrame', () => {
  it('asks the server for a link and opens it in a locked-down frame', async () => {
    render(<CanvasPageFrame artifact={artifact()} />);

    const frame = await screen.findByTitle('ma-page');
    expect(mockPost).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/canvas-drop\/embed-link$/),
      {
        canvasId: 'cnv_1',
      },
    );
    expect(frame).toHaveAttribute('src', embedUrl());
    expect(frame).toHaveAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups',
    );
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(frame).toHaveAttribute('allow', '');
  });

  it('asks for a new link at every opening, since a link serves once', async () => {
    const first = render(<CanvasPageFrame artifact={artifact()} />);
    await screen.findByTitle('ma-page');
    first.unmount();

    render(<CanvasPageFrame artifact={artifact()} />);
    await screen.findByTitle('ma-page');
    expect(mockPost).toHaveBeenCalledTimes(2);
  });

  it('asks for a new link on Reload', async () => {
    render(<CanvasPageFrame artifact={artifact()} />);
    await screen.findByTitle('ma-page');
    mockPost.mockResolvedValue({
      embedUrl: embedUrl('cdl1.bmV3.c2ln'),
      expiresAt: '2026-12-15T08:04:00.000Z',
      pageBaseHost: 'yvonnickfrin.page',
    });

    fireEvent.click(screen.getByRole('button', { name: 'com_ui_canvas_page_reload' }));

    await waitFor(() =>
      expect(screen.getByTitle('ma-page')).toHaveAttribute('src', embedUrl('cdl1.bmV3.c2ln')),
    );
    expect(mockPost).toHaveBeenCalledTimes(2);
  });

  it('always links to the public page address in a tab', async () => {
    render(<CanvasPageFrame artifact={artifact()} />);
    await screen.findByTitle('ma-page');

    const link = screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' });
    expect(link).toHaveAttribute('href', PAGE_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('falls back to the page origin when the tool answer had no address', async () => {
    render(<CanvasPageFrame artifact={artifact(null)} />);
    await screen.findByTitle('ma-page');

    expect(screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' })).toHaveAttribute(
      'href',
      PAGE_URL,
    );
  });

  it('refuses an address that is not a canvas-drop entry address', async () => {
    mockPost.mockResolvedValue({
      embedUrl: 'https://evil.example/.well-known/canvas-drop/embed?t=x',
      expiresAt: '2026-12-15T08:02:00.000Z',
    });
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
    expect(screen.queryByTitle('ma-page')).not.toBeInTheDocument();
  });

  it.each([
    ['CANVAS_NOT_FOUND', 'com_ui_canvas_page_not_found'],
    ['CANVAS_NOT_PUBLISHED', 'com_ui_canvas_page_not_published'],
    ['EMBED_DISABLED', 'com_ui_canvas_page_unavailable'],
    ['UPSTREAM_ERROR', 'com_ui_canvas_page_unavailable'],
    ['SOMETHING_NEW', 'com_ui_canvas_page_unavailable'],
  ])('shows %s and keeps the tab link', async (code, message) => {
    failWith(code);
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByTitle('ma-page')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' })).toHaveAttribute(
      'href',
      PAGE_URL,
    );
  });

  /** Fork (snotra): another canvas-drop instance serves its pages on its own host. */
  it('opens a page of another canvas-drop host, the one the server checked', async () => {
    const otherEntry = `https://ma-page.cd.localhost/.well-known/canvas-drop/embed?t=${TOKEN}`;
    mockStartupConfig.mockReturnValue({ canvasDropPageBaseHost: 'cd.localhost' });
    mockPost.mockResolvedValue({
      embedUrl: otherEntry,
      expiresAt: '2026-12-15T08:02:00.000Z',
      pageBaseHost: 'cd.localhost',
    });
    render(<CanvasPageFrame artifact={artifact('https://ma-page.cd.localhost/')} />);

    expect(await screen.findByTitle('ma-page')).toHaveAttribute('src', otherEntry);
    expect(screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' })).toHaveAttribute(
      'href',
      'https://ma-page.cd.localhost/',
    );
  });

  it.each([
    ['outside the host the server checked', 'cd.localhost', 'https://ma-page.evil.example'],
    ['with no host from the server', undefined, 'https://ma-page.yvonnickfrin.page'],
    ['with a host that takes a whole top-level domain', 'page', 'https://ma-page.page'],
  ])('refuses an entry address %s', async (_label, pageBaseHost, origin) => {
    mockPost.mockResolvedValue({
      embedUrl: `${origin}/.well-known/canvas-drop/embed?t=${TOKEN}`,
      expiresAt: '2026-12-15T08:02:00.000Z',
      pageBaseHost,
    });
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
    expect(screen.queryByTitle('ma-page')).not.toBeInTheDocument();
  });

  it('refuses a well-formed entry address on another site', async () => {
    mockPost.mockResolvedValue({
      embedUrl: `https://ma-page.evil.example/.well-known/canvas-drop/embed?t=${TOKEN}`,
      expiresAt: '2026-12-15T08:02:00.000Z',
      pageBaseHost: 'yvonnickfrin.page',
    });
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
    expect(screen.queryByTitle('ma-page')).not.toBeInTheDocument();
  });

  it.each(['javascript:alert(1)', 'https://evil.example/'])(
    'never links a tab to %s, an address outside canvas-drop',
    async (url) => {
      render(<CanvasPageFrame artifact={artifact(url)} />);
      await screen.findByTitle('ma-page');

      expect(screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' })).toHaveAttribute(
        'href',
        PAGE_URL,
      );
    },
  );

  it('ignores an artifact of this type that no page card registered', () => {
    /** A message can declare any artifact type in its text; only the card names `canvas-page-<id>`. */
    render(
      <CanvasPageFrame
        artifact={{ ...artifact(), id: 'page_application/vnd.snotra.canvas-page_x_msg-1' }}
      />,
    );

    expect(screen.getByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('shows a network failure as unavailable', async () => {
    mockPost.mockRejectedValue(new Error('Network Error'));
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
  });

  it('offers to reconnect canvas-drop, and opens its consent page', async () => {
    failWith('MCP_REAUTH_REQUIRED');
    mockReinitialize.mockResolvedValue({
      success: true,
      oauthRequired: true,
      oauthUrl: 'https://yvonnickfrin.page/oauth/authorize?state=s',
    });
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    render(<CanvasPageFrame artifact={artifact()} />);

    expect(await screen.findByText('com_ui_canvas_page_reauth')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_canvas_page_reconnect' }));

    await waitFor(() => expect(mockReinitialize).toHaveBeenCalledWith('canvas-drop'));
    expect(open).toHaveBeenCalledWith(
      'https://yvonnickfrin.page/oauth/authorize?state=s',
      '_blank',
      'noopener,noreferrer',
    );
    open.mockRestore();
  });

  it('shows nothing it cannot read from the artifact', () => {
    render(<CanvasPageFrame artifact={{ ...artifact(), content: 'not json' }} />);

    expect(screen.getByText('com_ui_canvas_page_unavailable')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });
});
