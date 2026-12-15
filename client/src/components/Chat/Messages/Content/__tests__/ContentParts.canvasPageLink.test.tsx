import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { ContentTypes } from 'librechat-data-provider';
import { fireEvent, render, screen } from '@testing-library/react';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { TMessageContentParts } from 'librechat-data-provider';
import ContentParts from '../ContentParts';
import store from '~/store';

/**
 * Fork (snotra), behaviour test: a reply that names the address of a canvas-drop page it
 * published. The reader sees a button that opens the page in the side panel, and a link to open
 * it in a tab; any other address stays a plain link. It reads only what the reader sees and the
 * panel state, from the message content parts as the server stores them.
 */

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
const UNKNOWN_PAGE_URL = 'https://autre-page.yvonnickfrin.page/';
const OTHER_URL = 'https://example.com/doc';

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

/** The messages of one conversation, sharing one artifacts store as in the app. */
function renderConversation(messages: Message[]) {
  let panel: Panel = { visible: false, currentArtifactId: null };
  getDefaultStore().set(isSubmittingFamily(0), false);
  render(
    <RecoilRoot>
      <PanelProbe
        onPanel={(next) => {
          panel = next;
        }}
      />
      {messages.map(({ content, isCreatedByUser = false }, position) => (
        <ContentParts
          key={position}
          messageId={`message-${position}`}
          content={content}
          isCreatedByUser={isCreatedByUser}
          isLast={position === messages.length - 1}
          isSubmitting={false}
          isLatestMessage={position === messages.length - 1}
          showThinking={false}
        />
      ))}
    </RecoilRoot>,
  );
  return { getPanel: () => panel };
}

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

    const tabLink = screen.getByRole('link', { name: 'com_ui_canvas_page_open_tab' });
    expect(tabLink).toHaveAttribute('href', PAGE_URL);
    expect(tabLink).toHaveAttribute('target', '_blank');
  });

  it('keeps a plain link for another host and for a page no card of the conversation knows', async () => {
    renderConversation([
      {
        content: [
          deploy,
          text(`Voir ${OTHER_URL} et ${UNKNOWN_PAGE_URL} puis [la page](${PAGE_URL}).`),
        ],
      },
    ]);

    expect(await screen.findByRole('button', { name: 'la page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: OTHER_URL })).toHaveAttribute('href', OTHER_URL);
    expect(screen.getByRole('link', { name: UNKNOWN_PAGE_URL })).toHaveAttribute(
      'href',
      UNKNOWN_PAGE_URL,
    );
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
