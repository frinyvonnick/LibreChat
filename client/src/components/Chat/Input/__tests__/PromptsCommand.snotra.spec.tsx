/**
 * Fork (snotra): the `/goal` entry of the `/` menu. Same harness as upstream's
 * `PromptsCommand.spec.tsx`, plus the startup config and the conversation endpoint.
 */
import React from 'react';
import { getDefaultStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { TPromptGroup } from 'librechat-data-provider';
import type { PromptOption } from '~/common';
import { navigationGenerationAtom } from '~/store/navigation';

const PLACEHOLDER = 'com_ui_command_usage_placeholder';

const mockSetShowPromptsPopover = jest.fn();
const mockShowPromptsPopover = { current: true };
const mockRequestAllPromptGroups = jest.fn();

jest.mock('recoil', () => {
  const actual = jest.requireActual('recoil');
  return {
    ...actual,
    useRecoilValue: jest.fn((atom: unknown) =>
      atom === 'show-prompts-popover' ? mockShowPromptsPopover.current : undefined,
    ),
    useSetRecoilState: jest.fn((atom: unknown) =>
      atom === 'show-prompts-popover' ? mockSetShowPromptsPopover : jest.fn(),
    ),
  };
});

jest.mock('~/store', () => ({
  __esModule: true,
  default: {
    showPromptsPopoverFamily: () => 'show-prompts-popover',
  },
}));

const mockRecordUsage = jest.fn();
const mockStartupConfig = { current: {} as { goalEnabled?: boolean } };
jest.mock('~/data-provider', () => ({
  useRecordPromptUsage: () => ({ mutate: mockRecordUsage }),
  useGetStartupConfig: () => ({ data: mockStartupConfig.current }),
}));

const mockPromptGroupsContext = jest.fn();
const mockConversation = { current: { conversationId: 'convo-1' as string | undefined } };
jest.mock('~/Providers', () => ({
  usePromptGroupsContext: () => mockPromptGroupsContext(),
  useChatContext: () => ({ conversation: mockConversation.current }),
}));

/** The real token lives in a module-level map keyed by composer index, which
 *  `useNewConvo` renews on a new-chat reset and keeps otherwise; the mock
 *  swaps in a plain symbol a test can renew by assignment. */
const mockDraftToken = { current: Symbol('new-conversation-draft') };
jest.mock('~/utils', () => ({
  ...jest.requireActual('~/utils'),
  getNewConversationDraftToken: () => mockDraftToken.current,
}));

jest.mock('~/components/Prompts', () => ({
  VariableDialog: ({ open, promptText }: { open: boolean; promptText?: string }) =>
    open ? <div data-testid="variable-dialog">{promptText}</div> : null,
}));

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => {
  const actual = jest.requireActual('@librechat/client');
  return {
    ...actual,
    useToastContext: () => ({ showToast: mockShowToast }),
  };
});

/** Native groups resolve from local text with no request; a test overrides this
 *  per-call to drive the Langfuse resolve paths. */
const mockResolve = jest.fn((group: TPromptGroup) =>
  Promise.resolve(group.productionPrompt?.prompt ?? ''),
);

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  activateCatalog: jest.fn(),
  usePromptContentResolver: () => mockResolve,
}));

import PromptsCommand from '../PromptsCommand';
import { useGoalMenuCommand } from '../goalMenu';

const makeTextarea = (initial = '/') => {
  const textarea = document.createElement('textarea');
  textarea.value = initial;
  document.body.appendChild(textarea);
  return { current: textarea } as React.MutableRefObject<HTMLTextAreaElement | null>;
};

const makePrompt = (overrides: Partial<PromptOption>): PromptOption => ({
  id: '1',
  type: 'prompt',
  label: 'Alpha',
  value: 'Alpha',
  description: '',
  ...overrides,
});

const promptGroups: PromptOption[] = [
  makePrompt({ id: '1', label: 'Alpha', value: 'Alpha' }),
  makePrompt({ id: '2', label: 'Beta', value: 'Beta' }),
];

const promptsMap = {
  '1': { _id: '1', productionPrompt: { prompt: 'Alpha body' } },
  '2': { _id: '2', productionPrompt: { prompt: 'Beta body' } },
};

const getInput = () => screen.getByPlaceholderText(PLACEHOLDER);

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  /* `clearAllMocks` keeps a queued `mockResolvedValueOnce`/`mockRejectedValueOnce` from a
     prior test; reset fully so each test starts from the plain pass-through resolver. */
  mockResolve.mockReset();
  mockResolve.mockImplementation((group: TPromptGroup) =>
    Promise.resolve(group.productionPrompt?.prompt ?? ''),
  );
  document.body.innerHTML = '';
  mockShowPromptsPopover.current = true;
  mockConversation.current = { conversationId: 'convo-1' };
  mockStartupConfig.current = {};
  mockDraftToken.current = Symbol('new-conversation-draft');
  getDefaultStore().set(navigationGenerationAtom, 0);
  mockPromptGroupsContext.mockReturnValue({
    hasAccess: true,
    allPromptGroups: {
      data: { promptGroups, promptsMap },
      isLoading: false,
    },
    requestAllPromptGroups: mockRequestAllPromptGroups,
  });
});

/** The menu as the composer draws it: `runGoalCommand` is set when `/goal` is on for the chat. */
const renderCommand = (
  runGoalCommand?: (text: string) => void,
  submitPrompt: (textPrompt: string) => void = jest.fn(),
) => {
  const textAreaRef = makeTextarea('/');
  render(
    <MemoryRouter initialEntries={['/c/convo-1']}>
      <PromptsCommand
        index={0}
        textAreaRef={textAreaRef}
        submitPrompt={submitPrompt}
        runGoalCommand={runGoalCommand}
      />
    </MemoryRouter>,
  );
  return textAreaRef;
};

/** `/goal` is typed, not saved as a prompt; the menu lists it so people find it. */
describe('PromptsCommand /goal entry', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'queryCommandSupported');
  });

  it('lists /goal first in an agent chat when the deployment turns goals on', () => {
    renderCommand(jest.fn());

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent('/goal');
    expect(options[0]).toHaveTextContent('com_ui_goal_command_description');
  });

  it('writes /goal in the composer on pick, without sending anything', () => {
    const submitPrompt = jest.fn();
    const runGoalCommand = jest.fn();
    const textAreaRef = renderCommand(runGoalCommand, submitPrompt);
    /* jsdom has no `execCommand`: the insert takes its fallback, as in a browser without it. */
    Object.assign(document, { queryCommandSupported: () => false });

    fireEvent.click(screen.getByText('/goal'));

    expect(textAreaRef.current?.value).toBe('/goal ');
    expect(document.activeElement).toBe(textAreaRef.current);
    expect(submitPrompt).not.toHaveBeenCalled();
    expect(runGoalCommand).not.toHaveBeenCalled();
    expect(mockRecordUsage).not.toHaveBeenCalled();
  });

  it('does not list /goal when the composer cannot run it', () => {
    renderCommand(undefined);

    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.queryByText('/goal')).toBeNull();
  });

  it('runs a /goal command typed after the slash on Enter, instead of dropping it', () => {
    const submitPrompt = jest.fn();
    const runGoalCommand = jest.fn();
    const textAreaRef = renderCommand(runGoalCommand, submitPrompt);
    Object.assign(document, { queryCommandSupported: () => false });

    for (const typed of ['goal', 'goal clear', 'goal all tests pass']) {
      fireEvent.change(getInput(), { target: { value: typed } });
      fireEvent.keyDown(getInput(), { key: 'Enter' });
      expect(runGoalCommand).toHaveBeenLastCalledWith(`/${typed}`);
    }
    expect(textAreaRef.current?.value).toBe('');
    expect(submitPrompt).not.toHaveBeenCalled();
    expect(mockRecordUsage).not.toHaveBeenCalled();
  });
});

describe('useGoalMenuCommand', () => {
  it('sends a /goal line from the composer in an agent chat when the deployment turns goals on', () => {
    mockStartupConfig.current = { goalEnabled: true };
    const submit = jest.fn();
    const { result } = renderHook(() => useGoalMenuCommand('agents', submit));

    result.current?.('/goal all tests pass');

    expect(submit).toHaveBeenCalledWith({ text: '/goal all tests pass' });
  });

  it.each([
    ['goals are off', {}, 'agents'],
    ['the chat is not with an agent', { goalEnabled: true }, 'openAI'],
  ])('gives the menu nothing to run when %s', (_label, startupConfig, endpoint) => {
    mockStartupConfig.current = startupConfig;
    const { result } = renderHook(() => useGoalMenuCommand(endpoint, jest.fn()));

    expect(result.current).toBeUndefined();
  });
});
