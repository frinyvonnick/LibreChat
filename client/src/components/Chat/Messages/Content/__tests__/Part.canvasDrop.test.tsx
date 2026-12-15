import React from 'react';
import { render } from '@testing-library/react';
import { ContentTypes } from 'librechat-data-provider';
import type { TMessageContentParts } from 'librechat-data-provider';
import Part from '../Part';

function mockStub(testId: string) {
  return function Stub() {
    return <div data-testid={testId} />;
  };
}

function mockPassthrough({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

jest.mock('../Parts', () => ({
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
jest.mock('~/components/Artifacts/CanvasPageCard', () => ({
  __esModule: true,
  default: ({ name, output, failed }: { name: string; output?: string; failed?: boolean }) => (
    <div
      data-testid="canvas-page-card"
      data-name={name}
      data-output={output}
      data-failed={String(failed)}
    />
  ),
}));

const agentCall = (toolCall: Record<string, unknown>) =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: { id: 'call_1', args: '{"id":"cnv_1"}', progress: 1, ...toolCall },
  }) as unknown as TMessageContentParts;

const renderPart = (part: TMessageContentParts) =>
  render(<Part part={part} isSubmitting={false} showCursor={false} isCreatedByUser={false} />);

/** Fork (snotra) L2: canvas-drop calls keep their tool card and gain the page card. */
describe('Part with canvas-drop tool calls', () => {
  it.each(['deploy_canvas_mcp_canvas-drop', 'create_canvas_mcp_canvas-drop'])(
    'draws the tool card and the page card for %s',
    (name) => {
      const { getByTestId } = renderPart(agentCall({ name, output: '{"url":"x"}' }));

      expect(getByTestId('tool-call')).toBeInTheDocument();
      expect(getByTestId('canvas-page-card')).toHaveAttribute('data-name', name);
      expect(getByTestId('canvas-page-card')).toHaveAttribute('data-output', '{"url":"x"}');
      expect(getByTestId('canvas-page-card')).toHaveAttribute('data-failed', 'false');
    },
  );

  it('marks a failed call so no page card shows', () => {
    const { getByTestId } = renderPart(
      agentCall({
        name: 'deploy_canvas_mcp_canvas-drop',
        output: 'Error: tool call failed: CONFLICT',
      }),
    );

    expect(getByTestId('canvas-page-card')).toHaveAttribute('data-failed', 'true');
  });

  it.each(['get_canvas_file_mcp_canvas-drop', 'deploy_canvas_mcp_other'])(
    'leaves %s to the generic card',
    (name) => {
      const { getByTestId, queryByTestId } = renderPart(agentCall({ name, output: '{}' }));

      expect(getByTestId('tool-call')).toBeInTheDocument();
      expect(queryByTestId('canvas-page-card')).not.toBeInTheDocument();
    },
  );
});
