import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { ContentTypes } from 'librechat-data-provider';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { TMessageContentParts } from 'librechat-data-provider';
import ContentParts from '../ContentParts';
import store from '~/store';

/**
 * Fork (snotra), behaviour test: a reply that names the address of a canvas-drop page, in a
 * conversation stored before the canvas-drop MCP App (a publishing call, no App). The reader sees
 * a link that opens the page in a new tab, the side panel stays closed and nothing asks the
 * server; any other address, and an address the person wrote, stays the upstream link. It reads
 * only what the reader sees, the panel state and the server calls, from the message content parts
 * as the server stores them.
 */

const mockPost = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    request: { ...actual.request, post: (...args: unknown[]) => mockPost(...args) },
  };
});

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
const TAB_LINK = 'com_ui_canvas_page_open_tab: the-infusion.yvonnickfrin.page';

const toolCall = (id: string, name: string, args: unknown, output = ''): TMessageContentParts =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: { id, name, args, output, progress: output ? 1 : 0.1 },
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
  const queryClient = new QueryClient();
  const frame = (shown: Message[], isSubmitting: boolean) => (
    <QueryClientProvider client={queryClient}>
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
    </QueryClientProvider>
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
});

afterEach(() => {
  resetSubmitting(getDefaultStore());
});

describe('the address of a canvas-drop page in a conversation from before the App', () => {
  it('opens the page in a new tab, the panel closed and the server not asked', async () => {
    const reply = renderConversation([
      { content: [deploy, text(`La page est en ligne : [la page](${PAGE_URL})`)] },
    ]);

    const link = await screen.findByRole('link', { name: 'la page' });
    expect(link).toHaveAttribute('href', PAGE_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: TAB_LINK })).toHaveAttribute('href', PAGE_URL);

    const before = reply.getPanel();
    expect(fireEvent.click(link)).toBe(true);
    expect(reply.getPanel()).toEqual(before);
    expect(reply.getPanel().currentArtifactId).toBeNull();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('is a page link as soon as the reply being written holds the whole address', async () => {
    const reply = renderConversation([{ content: [deploy, text('La page est en ligne : ')] }], {
      streaming: true,
    });
    reply.next([{ content: [deploy, text('La page est en ligne : https://the-infusion.yvo')] }]);
    reply.next([{ content: [deploy, text(`La page est en ligne : ${PAGE_URL}`)] }]);
    expect(await screen.findByRole('link', { name: TAB_LINK })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: PAGE_URL })).toHaveAttribute('target', '_blank');
  });

  it('keeps a plain link for another host', async () => {
    renderConversation([
      { content: [deploy, text(`Voir ${OTHER_URL} puis [la page](${PAGE_URL}).`)] },
    ]);

    expect(await screen.findByRole('link', { name: TAB_LINK })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: OTHER_URL })).toHaveAttribute('href', OTHER_URL);
    expect(screen.getAllByRole('link', { name: /com_ui_canvas_page_open_tab/ })).toHaveLength(1);
  });

  it('stays a plain link in a message the person wrote', async () => {
    renderConversation([
      { content: [deploy, text('Publiée.')] },
      { content: [text(`Regarde ${PAGE_URL}`)], isCreatedByUser: true },
    ]);

    expect(await screen.findByRole('link', { name: PAGE_URL })).toHaveAttribute('href', PAGE_URL);
    expect(screen.queryByRole('link', { name: TAB_LINK })).toBeNull();
  });
});
