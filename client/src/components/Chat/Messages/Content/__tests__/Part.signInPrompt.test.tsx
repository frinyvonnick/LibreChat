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
  ToolCall: (props: { auth?: string; expiresAt?: number }) => (
    <div data-testid="tool-call" data-auth={props.auth} data-expires-at={props.expiresAt} />
  ),
  AskUserQuestionCall: mockStub('ask-user-question-call'),
}));

/** Fork (snotra): a saved sign-in call hands its prompt and the prompt's expiry to the card. */
describe('Part with a saved sign-in call', () => {
  it('passes the sign-in address and its expiry to the tool card', () => {
    const part = {
      type: ContentTypes.TOOL_CALL,
      [ContentTypes.TOOL_CALL]: {
        id: 'call_1',
        name: 'sign_in_mcp_canvas-drop',
        args: '',
        output: 'The user is asked to sign in',
        progress: 1,
        auth: 'https://canvas.example.com/authorize',
        expires_at: 1_900_000_000_000,
      },
    } as unknown as TMessageContentParts;

    const { getByTestId } = render(
      <Part part={part} isSubmitting={false} showCursor={false} isCreatedByUser={false} />,
    );

    expect(getByTestId('tool-call')).toHaveAttribute(
      'data-auth',
      'https://canvas.example.com/authorize',
    );
    expect(getByTestId('tool-call')).toHaveAttribute('data-expires-at', '1900000000000');
  });
});
