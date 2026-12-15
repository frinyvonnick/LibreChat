import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { ContentTypes } from 'librechat-data-provider';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { TMessageContentParts } from 'librechat-data-provider';
import ContentParts from '../ContentParts';
import store from '~/store';

/**
 * Fork (snotra), behaviour test: a reply that names the address of a canvas-drop page. The
 * reader sees a button that opens the page in the side panel, and a link to open it in a tab;
 * a page the conversation did not publish is first resolved by the server; any other address,
 * and a page the server cannot find, stays a plain link. It reads only what the reader sees, the
 * panel state and the one server call, from the message content parts as the server stores them.
 */

const mockPost = jest.fn();
const mockReinitialize = jest.fn();

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: { post: (...args: unknown[]) => mockPost(...args) },
}));

jest.mock('librechat-data-provider/react-query', () => ({
  ...jest.requireActual('librechat-data-provider/react-query'),
  useReinitializeMCPServerMutation: () => ({ mutateAsync: mockReinitialize, isLoading: false }),
}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: {} }),
  useSubagentAttachmentCallsQueries: () => [],
  useFileDownload: () => ({ refetch: jest.fn() }),
}));

jest.mock('~/hooks', () => ({
  scheduleMessageContentLayoutReconcile: jest.fn(() => jest.fn()),
  useLocalize: () => (key: string) => key,
}));

jest.mock('~/hooks/MCP', () => ({
  useMCPIconMap: () => new Map(),
  useMCPServerNames: () => ['canvas-drop'],
}));

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useMediaQuery: () => false,
  useLocalize: () => (key: string) => key,
}));

const PAGE_URL = 'https://the-infusion.yvonnickfrin.page/';
const OTHER_URL = 'https://example.com/doc';
const ELSEWHERE_URL = 'https://jardin.yvonnickfrin.page/';

function failWith(code: string) {
  mockPost.mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { code } } });
}

const toolCall = (id: string, name: string, args: unknown, output = ''): TMessageContentParts =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: { id, name, args, output, progress: output ? 1 : 0.1 },
  }) as unknown as TMessageContentParts;

/** One filled label per tool batch, as `activityLabel: true` writes them. */
const batchLabel = (id: string, value: string): TMessageContentParts =>
  ({
    type: ContentTypes.ACTIVITY_LABEL,
    [ContentTypes.ACTIVITY_LABEL]: value,
    tool_call_ids: [id],
    status: 'ok',
    pending: false,
  }) as unknown as TMessageContentParts;

/** A phase summary that folds the labeled groups between two content indexes. */
const phaseOver = (start: number, end: number): TMessageContentParts =>
  ({
    type: ContentTypes.ACTIVITY_LABEL,
    [ContentTypes.ACTIVITY_LABEL]: 'Built and published the page',
    activity_label_type: 'phase',
    activity_start_index: start,
    activity_end_index: end,
    activity_count: end - start,
    pending: false,
  }) as unknown as TMessageContentParts;

const text = (value: string): TMessageContentParts =>
  ({ type: ContentTypes.TEXT, text: value }) as unknown as TMessageContentParts;

const deploy = toolCall(
  'call_1',
  'deploy_canvas_mcp_canvas-drop',
  JSON.stringify({ id: 'cnv_1', files: [] }),
  JSON.stringify({ outcome: 'published', url: PAGE_URL }),
);

interface Panel {
  visible: boolean;
  currentArtifactId: string | null;
}

const PanelProbe = ({ onPanel }: { onPanel: (panel: Panel) => void }) => {
  const visible = useRecoilValue(store.artifactsVisibility);
  const currentArtifactId = useRecoilValue(store.currentArtifactId);
  React.useEffect(() => {
    onPanel({ visible, currentArtifactId });
  });
  return null;
};

type Message = { content: TMessageContentParts[]; isCreatedByUser?: boolean };

/**
 * The messages of one conversation, sharing one artifacts store as in the app. `next` shows
 * them again with new content, as a reply that goes on or a history that grows.
 */
function renderConversation(messages: Message[], { streaming = false } = {}) {
  let panel: Panel = { visible: false, currentArtifactId: null };
  const frame = (shown: Message[], isSubmitting: boolean) => (
    <RecoilRoot>
      <PanelProbe
        onPanel={(next) => {
          panel = next;
        }}
      />
      {shown.map(({ content, isCreatedByUser = false }, position) => (
        <ContentParts
          key={position}
          messageId={`message-${position}`}
          content={content}
          isCreatedByUser={isCreatedByUser}
          isLast={position === shown.length - 1}
          isSubmitting={isSubmitting && position === shown.length - 1}
          isLatestMessage={position === shown.length - 1}
          showThinking={false}
        />
      ))}
    </RecoilRoot>
  );
  getDefaultStore().set(isSubmittingFamily(0), streaming);
  const { rerender } = render(frame(messages, streaming));
  return {
    getPanel: () => panel,
    next: (shown: Message[], isSubmitting = streaming) => {
      getDefaultStore().set(isSubmittingFamily(0), isSubmitting);
      rerender(frame(shown, isSubmitting));
    },
  };
}

beforeEach(() => {
  mockPost.mockReset();
  mockReinitialize.mockReset();
});

afterEach(() => {
  resetSubmitting(getDefaultStore());
});

describe('the address of a canvas-drop page in a reply', () => {
  it('is a button that opens the page in the panel, with a link to open it in a tab', async () => {
    const reply = renderConversation([
      { content: [deploy, text(`La page est en ligne : ${PAGE_URL}`)] },
    ]);

    const button = await screen.findByRole('button', { name: PAGE_URL });
    expect(screen.queryByRole('link', { name: PAGE_URL })).toBeNull();
    expect(reply.getPanel().currentArtifactId).toBeNull();

    fireEvent.click(button);
    expect(reply.getPanel().visible).toBe(true);
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');

    const tabLink = screen.getByRole('link', {
      name: 'com_ui_canvas_page_open_tab: the-infusion.yvonnickfrin.page',
    });
    expect(tabLink).toHaveAttribute('href', PAGE_URL);
    expect(tabLink).toHaveAttribute('target', '_blank');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('opens a page published elsewhere, once the server named it', async () => {
    mockPost.mockResolvedValue({ canvasId: 'cnv_7', url: ELSEWHERE_URL });
    const reply = renderConversation([{ content: [text(`Ta page : ${ELSEWHERE_URL}`)] }]);

    const button = await screen.findByRole('button', { name: ELSEWHERE_URL });
    expect(
      screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab: jardin.yvonnickfrin.page' }),
    ).toHaveAttribute('href', ELSEWHERE_URL);
    expect(mockPost).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_7'));
    expect(reply.getPanel().visible).toBe(true);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][0]).toMatch(/\/api\/canvas-drop\/resolve-page$/);
    expect(mockPost.mock.calls[0][1]).toEqual({ pageUrl: ELSEWHERE_URL });
  });

  it('turns back into a plain link when the server cannot find the page', async () => {
    failWith('CANVAS_NOT_FOUND');
    const reply = renderConversation([{ content: [text(`Ta page : ${ELSEWHERE_URL}`)] }]);

    fireEvent.click(await screen.findByRole('button', { name: ELSEWHERE_URL }));

    expect(await screen.findByRole('link', { name: ELSEWHERE_URL })).toHaveAttribute(
      'href',
      ELSEWHERE_URL,
    );
    expect(screen.queryByRole('button', { name: ELSEWHERE_URL })).toBeNull();
    expect(reply.getPanel().currentArtifactId).toBeNull();
  });

  it('offers to reconnect canvas-drop when the sign-in is needed', async () => {
    failWith('MCP_REAUTH_REQUIRED');
    mockReinitialize.mockResolvedValue({});
    renderConversation([{ content: [text(`Ta page : ${ELSEWHERE_URL}`)] }]);

    fireEvent.click(await screen.findByRole('button', { name: ELSEWHERE_URL }));
    const reconnect = await screen.findByRole('button', { name: 'com_ui_canvas_page_reconnect' });
    expect(screen.getByRole('button', { name: ELSEWHERE_URL })).toBeInTheDocument();

    fireEvent.click(reconnect);
    await waitFor(() => expect(mockReinitialize).toHaveBeenCalledWith('canvas-drop'));
  });

  it('opens the page from history when a phase folds the publishing tools', async () => {
    const tools = [
      text('Je publie.'),
      toolCall('call_0', 'tool_search', '{"query":"canvas"}', 'canvas-drop tools'),
      batchLabel('call_0', 'Found the canvas tools'),
      deploy,
      batchLabel('call_1', 'Published the page'),
    ];
    const reply = renderConversation([
      { content: [...tools, phaseOver(1, 5), text(`Voici [la page](${PAGE_URL}).`)] },
    ]);

    expect(
      await screen.findByRole('button', { name: /Built and published the page/ }),
    ).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(await screen.findByRole('button', { name: 'la page' }));
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('is a button as soon as the reply being written holds the whole address', async () => {
    const reply = renderConversation([{ content: [deploy, text('La page est en ligne : ')] }], {
      streaming: true,
    });
    reply.next([{ content: [deploy, text('La page est en ligne : https://the-infusion.yvo')] }]);
    reply.next([{ content: [deploy, text(`La page est en ligne : ${PAGE_URL}`)] }]);
    expect(await screen.findByRole('button', { name: PAGE_URL })).toBeInTheDocument();

    reply.next(
      [{ content: [deploy, text(`La page est en ligne : ${PAGE_URL} et voilà.`)] }],
      false,
    );
    fireEvent.click(await screen.findByRole('button', { name: PAGE_URL }));
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('keeps the page address after a later call about the page that names none', async () => {
    const update = toolCall(
      'call_2',
      'update_canvas_mcp_canvas-drop',
      JSON.stringify({ id: 'cnv_1', title: 'Nouveau titre' }),
      JSON.stringify({ id: 'cnv_1', title: 'Nouveau titre' }),
    );
    const reply = renderConversation([
      { content: [deploy, text(`Publiée : [la page](${PAGE_URL})`)] },
      { content: [update, text(`Renommée : [toujours la page](${PAGE_URL})`)] },
    ]);

    fireEvent.click(await screen.findByRole('button', { name: 'toujours la page' }));
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');
    fireEvent.click(screen.getByRole('button', { name: 'la page' }));
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('keeps a plain link for another host', async () => {
    renderConversation([
      {
        content: [deploy, text(`Voir ${OTHER_URL} puis [la page](${PAGE_URL}).`)],
      },
    ]);

    expect(await screen.findByRole('button', { name: 'la page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: OTHER_URL })).toHaveAttribute('href', OTHER_URL);
  });

  it('stays a plain link in a message the person wrote', async () => {
    renderConversation([
      { content: [deploy, text('Publiée.')] },
      { content: [text(`Regarde ${PAGE_URL}`)], isCreatedByUser: true },
    ]);

    expect(await screen.findByRole('link', { name: PAGE_URL })).toHaveAttribute('href', PAGE_URL);
    expect(screen.queryByRole('button', { name: PAGE_URL })).toBeNull();
  });
});
