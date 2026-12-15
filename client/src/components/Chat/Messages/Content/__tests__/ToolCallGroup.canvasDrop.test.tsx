import React from 'react';
import { getDefaultStore } from 'jotai';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { ContentTypes } from 'librechat-data-provider';
import { fireEvent, render, screen } from '@testing-library/react';
import { isSubmittingFamily, resetSubmitting } from '@librechat/chat/react';
import type { TMessageContentParts } from 'librechat-data-provider';
import type { PartWithIndex } from '../ParallelContent';
import { canvasPageArtifactId } from '~/components/Artifacts/canvasDropTools';
import { MessageContext } from '~/Providers/MessageContext';
import '~/Providers/MessagePartsHostContext';
import ActivityPhaseGroup from '../ActivityPhaseGroup';
import ToolCallGroup from '../ToolCallGroup';
import store from '~/store';
import Part from '../Part';

function mockStub(testId: string) {
  return function Stub() {
    return <div data-testid={testId} />;
  };
}

function mockPassthrough({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

jest.mock('~/hooks', () => ({
  scheduleMessageContentLayoutReconcile: jest.fn(() => jest.fn()),
  useLocalize:
    () =>
    (key: string): string =>
      key,
}));
jest.mock('~/hooks/MCP', () => ({
  useMCPIconMap: () => new Map(),
  useMCPServerNames: () => ['canvas-drop'],
}));
jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: {} }),
}));
jest.mock('~/components/MCPUIResource', () => ({ MCPAppViews: () => null }));
jest.mock('../ToolOutput', () => ({
  StackedToolIcons: mockStub('stacked-icons'),
  getMCPServerName: () => '',
}));
jest.mock('../Parts', () => ({
  AttachmentGroup: mockStub('attachment-group'),
  ImageGen: mockStub('image-gen'),
  ExecuteCode: mockStub('execute-code'),
  AgentUpdate: mockStub('agent-update'),
  EmptyText: mockStub('empty-text'),
  Reasoning: mockStub('reasoning'),
  ReasoningMarker: mockStub('reasoning-marker'),
  Summary: mockStub('summary'),
  Text: mockStub('text'),
  SkillCall: mockStub('skill-call'),
  MemoryCall: mockStub('memory-call'),
  ReadFileCall: mockStub('read-file-call'),
  FileAuthoringCall: mockStub('file-authoring-call'),
  BashCall: mockStub('bash-call'),
  SubagentCall: mockStub('subagent-call'),
  SteerPart: mockStub('steer-part'),
}));
jest.mock('../Parts/BackgroundTaskCall', () => ({
  __esModule: true,
  default: mockStub('background-task-call'),
}));
jest.mock('../MessageContent', () => ({ ErrorMessage: mockStub('error-message') }));
jest.mock('../AskUserQuestion', () => ({
  __esModule: true,
  default: mockStub('ask-user-question'),
}));
jest.mock('../RetrievalCall', () => ({ __esModule: true, default: mockStub('retrieval-call') }));
jest.mock('../ToolApproval', () => ({ __esModule: true, default: mockStub('tool-approval') }));
jest.mock('../AgentHandoff', () => ({ __esModule: true, default: mockStub('agent-handoff') }));
jest.mock('../CodeAnalyze', () => ({ __esModule: true, default: mockStub('code-analyze') }));
jest.mock('../WebSearch', () => ({ __esModule: true, default: mockStub('web-search') }));
jest.mock('../Image', () => ({ __esModule: true, default: mockStub('image') }));
jest.mock('@librechat/chat/components', () => ({
  ...jest.requireActual('@librechat/chat/components'),
  Container: mockPassthrough,
  ToolPreparation: mockPassthrough,
  ToolCall: mockStub('tool-call'),
  AskUserQuestionCall: mockStub('ask-user-question-call'),
}));

const PAGE_URL = 'https://ma-page.yvonnickfrin.page/';

const toolCall = (id: string, name: string, args: unknown, output: string): TMessageContentParts =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: { id, name, args, output, progress: 1 },
  }) as unknown as TMessageContentParts;

/** The sequence seen in prod on 15/12: search, create, publish, then a check that fails. */
const publishSequence = (): PartWithIndex[] => [
  { idx: 0, part: toolCall('call_0', 'tool_search', '{"query":"canvas"}', 'canvas-drop tools') },
  {
    idx: 1,
    part: toolCall(
      'call_1',
      'create_canvas_mcp_canvas-drop',
      '{"title":"Ma page"}',
      JSON.stringify({ id: 'cnv_1', url: PAGE_URL }),
    ),
  },
  {
    idx: 2,
    part: toolCall(
      'call_2',
      'deploy_canvas_mcp_canvas-drop',
      JSON.stringify({ id: 'cnv_1', files: [] }),
      JSON.stringify({ outcome: 'published', url: PAGE_URL }),
    ),
  },
  {
    idx: 3,
    part: toolCall(
      'call_3',
      'verify_canvas_mcp_canvas-drop',
      '{"id":"cnv_1"}',
      'Error processing tool verify_canvas_mcp_canvas-drop: PRIVATE_NEEDS_EMBED',
    ),
  },
];

/** A filled batch label: the group collapses as soon as it lands, even during the reply. */
const settledLabel: PartWithIndex = {
  idx: 4,
  part: {
    type: ContentTypes.ACTIVITY_LABEL,
    [ContentTypes.ACTIVITY_LABEL]: 'Published the page',
    status: 'ok',
  } as unknown as TMessageContentParts,
};

interface Snapshot {
  visibility: boolean;
  currentArtifactId: string | null;
}

const Probe = ({ onSnapshot }: { onSnapshot: (snapshot: Snapshot) => void }) => {
  const visibility = useRecoilValue(store.artifactsVisibility);
  const currentArtifactId = useRecoilValue(store.currentArtifactId);
  React.useEffect(() => {
    onSnapshot({ visibility, currentArtifactId });
  });
  return null;
};

/** A settled phase summary: a synthesized phase folds labeled tool groups as soon as it lands. */
const phaseLabel = {
  type: ContentTypes.ACTIVITY_LABEL,
  activity_label: 'Built and published the page',
  activity_label_type: 'phase',
  activity_start_index: 0,
  pending: false,
} as Extract<TMessageContentParts, { type: ContentTypes.ACTIVITY_LABEL }>;

function renderGroup({
  streaming,
  inPhase = false,
  parts = publishSequence(),
}: {
  streaming: boolean;
  inPhase?: boolean;
  parts?: PartWithIndex[];
}) {
  let snapshot: Snapshot = { visibility: false, currentArtifactId: null };
  const renderPart = (part: TMessageContentParts, idx: number, isLastPart: boolean) => (
    <Part
      key={idx}
      part={part}
      isSubmitting={streaming}
      showCursor={false}
      isCreatedByUser={false}
      isLast={isLastPart}
    />
  );
  const group = (
    <ToolCallGroup
      parts={parts}
      labelPart={settledLabel}
      isSubmitting={streaming}
      isLast={streaming}
      showThinking={false}
      lastContentIdx={4}
      renderPart={renderPart}
      withinActivityPhase={inPhase}
    />
  );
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
        {inPhase ? (
          <ActivityPhaseGroup
            labelPart={phaseLabel}
            hasContent
            spanParts={parts.map(({ part }) => part)}
          >
            {group}
          </ActivityPhaseGroup>
        ) : (
          group
        )}
      </MessageContext.Provider>
    </RecoilRoot>,
  );
  return () => snapshot;
}

const pageRows = () => screen.queryAllByRole('button', { name: /ma-page/ });

afterEach(() => {
  resetSubmitting(getDefaultStore());
});

/** Fork (snotra) L2: the page card of a canvas-drop call lives outside the folding group body. */
describe('ToolCallGroup with canvas-drop calls', () => {
  it('opens the panel on publication while the group is collapsed', () => {
    const getSnapshot = renderGroup({ streaming: true });

    expect(screen.getByRole('button', { name: /Published the page/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByTestId('tool-call')).not.toBeInTheDocument();
    expect(getSnapshot().currentArtifactId).toBe(canvasPageArtifactId('cnv_1'));
    expect(getSnapshot().visibility).toBe(true);
  });

  it('keeps the page card visible outside the collapsed group and opens it on click', () => {
    const getSnapshot = renderGroup({ streaming: false });

    expect(screen.queryByTestId('tool-call')).not.toBeInTheDocument();
    expect(pageRows()).toHaveLength(1);
    expect(screen.getByTestId('tool-call-group-panel')).not.toContainElement(pageRows()[0]);
    expect(getSnapshot().currentArtifactId).toBeNull();

    fireEvent.click(pageRows()[0]);
    expect(getSnapshot().currentArtifactId).toBe(canvasPageArtifactId('cnv_1'));
  });

  it('draws no page card for a failed publication in a collapsed group', () => {
    const failedDeploy = toolCall(
      'call_2',
      'deploy_canvas_mcp_canvas-drop',
      JSON.stringify({ id: 'cnv_1', files: [] }),
      'Error processing tool deploy_canvas_mcp_canvas-drop: CONFLICT',
    );
    const getSnapshot = renderGroup({
      streaming: true,
      parts: [publishSequence()[0], { idx: 2, part: failedDeploy }],
    });

    expect(screen.getByRole('button', { name: /Published the page/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(pageRows()).toHaveLength(0);
    expect(getSnapshot().currentArtifactId).toBeNull();
  });

  it('draws the page card once when the group is opened', () => {
    renderGroup({ streaming: false });

    fireEvent.click(screen.getByRole('button', { name: /Published the page/ }));

    expect(screen.getAllByTestId('tool-call')).toHaveLength(4);
    expect(pageRows()).toHaveLength(1);
  });

  it('opens the panel and keeps the card when an activity phase folds the group', () => {
    const getSnapshot = renderGroup({ streaming: true, inPhase: true });

    expect(screen.getByRole('button', { name: /Built and published the page/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByTestId('tool-call')).not.toBeInTheDocument();
    expect(pageRows()).toHaveLength(1);
    expect(getSnapshot().currentArtifactId).toBe(canvasPageArtifactId('cnv_1'));
  });

  it('draws the page card once when the phase and its group are opened', () => {
    renderGroup({ streaming: false, inPhase: true });

    fireEvent.click(screen.getByRole('button', { name: /Built and published the page/ }));
    fireEvent.click(screen.getByRole('button', { name: /Published the page/ }));

    expect(screen.getAllByTestId('tool-call')).toHaveLength(4);
    expect(pageRows()).toHaveLength(1);
  });
});
