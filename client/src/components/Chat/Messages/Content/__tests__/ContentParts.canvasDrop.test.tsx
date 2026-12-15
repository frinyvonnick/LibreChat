import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { ContentTypes } from 'librechat-data-provider';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { TMessageContentParts } from 'librechat-data-provider';
import ContentParts from '../ContentParts';
import store from '~/store';

/**
 * Fork (snotra) L2, behaviour test: what the reader sees of a canvas-drop publication, from the
 * message content parts as the server stores them. It only reads the page row and the side
 * panel state, so it holds whatever the group and phase components look like upstream.
 */

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: {} }),
  useSubagentAttachmentCallsQueries: () => [],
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

const PAGE_URL = 'https://ma-page.yvonnickfrin.page/';
const PAGE_ROW = /ma-page/;

const toolCall = (id: string, name: string, args: unknown, output = ''): TMessageContentParts =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: { id, name, args, output, progress: output ? 1 : 0.1 },
  }) as unknown as TMessageContentParts;

/** One filled label per tool batch, as `activityLabel: true` writes them. */
const batchLabel = (id: string, text: string): TMessageContentParts =>
  ({
    type: ContentTypes.ACTIVITY_LABEL,
    [ContentTypes.ACTIVITY_LABEL]: text,
    tool_call_ids: [id],
    status: 'ok',
    pending: false,
  }) as unknown as TMessageContentParts;

const text = (value: string): TMessageContentParts =>
  ({ type: ContentTypes.TEXT, text: value }) as unknown as TMessageContentParts;

const search = toolCall('call_0', 'tool_search', '{"query":"canvas"}', 'canvas-drop tools');
const create = toolCall(
  'call_1',
  'create_canvas_mcp_canvas-drop',
  '{"title":"Ma page"}',
  JSON.stringify({ id: 'cnv_1', url: PAGE_URL }),
);
const deployArgs = JSON.stringify({ id: 'cnv_1', files: [] });
const deployRunning = toolCall('call_2', 'deploy_canvas_mcp_canvas-drop', deployArgs);
const deploy = toolCall(
  'call_2',
  'deploy_canvas_mcp_canvas-drop',
  deployArgs,
  JSON.stringify({ outcome: 'published', url: PAGE_URL }),
);
const verify = toolCall(
  'call_3',
  'verify_canvas_mcp_canvas-drop',
  '{"id":"cnv_1"}',
  'Error processing tool verify_canvas_mcp_canvas-drop: PRIVATE_NEEDS_EMBED',
);

/** The reply seen in prod on 15/12, step by step. */
const before = [
  text('Je crée la page.'),
  search,
  batchLabel('call_0', 'Found the canvas tools'),
  create,
  batchLabel('call_1', 'Created the page'),
];
const whilePublishing = [...before, deployRunning];
const published = [...before, deploy, batchLabel('call_2', 'Published the page')];
const finished = [
  ...published,
  verify,
  batchLabel('call_3', 'Checked the page'),
  text('La page est publiée.'),
];

/** A phase summary that lands after the reply went on: it folds the labeled groups above. */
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

function renderReply(content: TMessageContentParts[], { streaming }: { streaming: boolean }) {
  let panel: Panel = { visible: false, currentArtifactId: null };
  getDefaultStore().set(isSubmittingFamily(0), streaming);
  const frame = (parts: TMessageContentParts[], isSubmitting: boolean) => (
    <RecoilRoot>
      <PanelProbe
        onPanel={(next) => {
          panel = next;
        }}
      />
      <ContentParts
        messageId="response-1"
        content={parts}
        isCreatedByUser={false}
        isLast
        isSubmitting={isSubmitting}
        isLatestMessage
        showThinking={false}
      />
    </RecoilRoot>
  );
  const { rerender } = render(frame(content, streaming));
  return {
    getPanel: () => panel,
    next: (parts: TMessageContentParts[], isSubmitting = streaming) => {
      getDefaultStore().set(isSubmittingFamily(0), isSubmitting);
      rerender(frame(parts, isSubmitting));
      act(() => {
        jest.advanceTimersByTime(1000);
      });
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  resetSubmitting(getDefaultStore());
});

describe('a canvas-drop publication in a reply', () => {
  it('opens the page in the panel on publication and keeps its row after the tools fold', () => {
    const reply = renderReply(whilePublishing, { streaming: true });
    expect(reply.getPanel().currentArtifactId).toBeNull();

    reply.next(published);
    expect(reply.getPanel().visible).toBe(true);
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');

    reply.next(finished);
    reply.next(finished, false);
    expect(screen.getAllByRole('button', { name: PAGE_ROW })).toHaveLength(1);
  });

  it('shows the page row in history without opening the panel, and opens it on click', () => {
    const reply = renderReply(finished, { streaming: false });

    expect(reply.getPanel().currentArtifactId).toBeNull();
    const rows = screen.getAllByRole('button', { name: PAGE_ROW });
    expect(rows).toHaveLength(1);

    fireEvent.click(rows[0]);
    expect(reply.getPanel().visible).toBe(true);
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');
  });

  it('never opens the panel again once the reader closed it, when a phase folds the card', () => {
    const reply = renderReply(whilePublishing, { streaming: true });
    reply.next(published);
    expect(reply.getPanel().currentArtifactId).toBe('canvas-page-cnv_1');

    fireEvent.click(screen.getByRole('button', { name: PAGE_ROW }));
    expect(reply.getPanel().currentArtifactId).toBeNull();

    const folded = [...finished.slice(0, -1), phaseOver(1, 9), finished[finished.length - 1]];
    reply.next(folded);
    expect(screen.getByRole('button', { name: /Built and published the page/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(reply.getPanel().currentArtifactId).toBeNull();
    expect(screen.getAllByRole('button', { name: PAGE_ROW })).toHaveLength(1);

    reply.next(folded, false);
    expect(reply.getPanel().currentArtifactId).toBeNull();
    expect(screen.getAllByRole('button', { name: PAGE_ROW })).toHaveLength(1);
  });
});
