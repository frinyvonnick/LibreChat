import { dataService } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, fireEvent, renderHook } from '@testing-library/react';
import type { TConversationGoal } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import GoalChip, { useGoalCommand, useGoalCommandGate } from '../GoalChip';

jest.mock('librechat-data-provider', () => {
  const actual =
    jest.requireActual<typeof import('librechat-data-provider')>('librechat-data-provider');
  return { ...actual, dataService: { ...actual.dataService } };
});

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));

/** Goals are on (`snotra.goal` of librechat.yaml) unless a test turns them off. */
const mockStartupConfig = { current: { goalEnabled: true } as { goalEnabled?: boolean } };
jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartupConfig.current }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values == null ? key : `${key}(${Object.values(values).join(',')})`,
}));

const goal = (overrides: Partial<TConversationGoal> = {}): TConversationGoal => ({
  conversationId: 'convo-1',
  condition: 'all tests pass',
  status: 'active',
  startedAt: '2026-12-21T10:00:00Z',
  relaunches: 2,
  maxRelaunches: 50,
  pendingRelaunch: null,
  lastVerdict: { verdict: 'not_yet', reason: 'two tests fail', at: '2026-12-21T10:05:00Z' },
  ...overrides,
});

function wrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  mockStartupConfig.current = { goalEnabled: true };
  mockShowToast.mockClear();
});

describe('GoalChip', () => {
  let getGoal: jest.SpyInstance;
  let clearGoal: jest.SpyInstance;

  beforeEach(() => {
    getGoal = jest.spyOn(dataService, 'getConversationGoal');
    clearGoal = jest.spyOn(dataService, 'clearConversationGoal');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the active goal, its relaunches and its last verdict, with a Stop button', async () => {
    getGoal.mockResolvedValue({ goal: goal() });
    clearGoal.mockResolvedValue({ goal: goal({ status: 'cleared' }) });

    render(<GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />, {
      wrapper: wrapper(),
    });

    expect(await screen.findByText('all tests pass')).toBeInTheDocument();
    expect(screen.getByText('com_ui_goal_active')).toBeInTheDocument();
    expect(screen.getByText('com_ui_goal_relaunches(2,50)')).toBeInTheDocument();
    expect(screen.getByText('two tests fail')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'com_ui_goal_stop' }));

    await waitFor(() => expect(clearGoal).toHaveBeenCalledWith('convo-1'));
    await waitFor(() => expect(screen.queryByText('all tests pass')).not.toBeInTheDocument());
  });

  it('gives the whole condition and reason on hover, and unfolds them on click', async () => {
    const condition = 'the gate passes '.repeat(20).trim();
    const reason = 'two tests still fail in the integration suite '.repeat(5).trim();
    getGoal.mockResolvedValue({
      goal: goal({ condition, lastVerdict: { verdict: 'not_yet', reason, at: '' } }),
    });

    render(<GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />, {
      wrapper: wrapper(),
    });

    const conditionText = await screen.findByText(condition);
    const reasonText = screen.getByText(reason);
    expect(conditionText).toHaveAttribute('title', condition);
    expect(reasonText).toHaveAttribute('title', reason);
    expect(conditionText).toHaveClass('truncate');

    const toggle = screen.getByRole('button', { name: new RegExp(condition.slice(0, 20)) });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(condition)).not.toHaveClass('truncate');
    expect(screen.getByText(reason)).not.toHaveClass('truncate');
  });

  it('shows the goal as soon as /goal <condition> is sent, then what the server says', async () => {
    function Composer({ id, isSubmitting }: { id: string; isSubmitting: boolean }) {
      const run = useGoalCommand(id);
      return (
        <>
          <button
            type="button"
            aria-label="send goal"
            onClick={() => run('/goal all tests pass')}
          />
          <button type="button" aria-label="send text" onClick={() => run('hello')} />
          <GoalChip conversationId={id} endpoint="agents" isSubmitting={isSubmitting} />
        </>
      );
    }
    getGoal.mockResolvedValue({ goal: null });
    const { rerender } = render(<Composer id="new" isSubmitting={false} />, {
      wrapper: wrapper(),
    });

    fireEvent.click(screen.getByRole('button', { name: 'send goal' }));
    rerender(<Composer id="new" isSubmitting={true} />);
    expect(screen.getByText('all tests pass')).toBeInTheDocument();
    expect(screen.getByText('com_ui_goal_active')).toBeInTheDocument();

    /* The server created the conversation; its goal is not read back yet. */
    rerender(<Composer id="convo-9" isSubmitting={true} />);
    await waitFor(() => expect(getGoal).toHaveBeenCalledWith('convo-9'));
    expect(screen.getByText('all tests pass')).toBeInTheDocument();

    getGoal.mockResolvedValue({ goal: goal({ conversationId: 'convo-9', status: 'met' }) });
    rerender(<Composer id="convo-9" isSubmitting={false} />);
    expect(await screen.findByText('com_ui_goal_status_met')).toBeInTheDocument();

    getGoal.mockResolvedValue({ goal: null });
    fireEvent.click(screen.getByRole('button', { name: 'send text' }));
    rerender(<Composer id="convo-10" isSubmitting={true} />);
    await waitFor(() => expect(getGoal).toHaveBeenCalledWith('convo-10'));
    expect(screen.queryByText('all tests pass')).not.toBeInTheDocument();
  });

  it('shows how a finished goal ended, with its reason', async () => {
    getGoal.mockResolvedValue({
      goal: goal({
        status: 'budget_exhausted',
        lastVerdict: { verdict: 'budget_exhausted', reason: 'All 50 relaunches are used.', at: '' },
      }),
    });

    render(<GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />, {
      wrapper: wrapper(),
    });

    expect(await screen.findByText('com_ui_goal_status_budget_exhausted')).toBeInTheDocument();
    expect(screen.getByText('All 50 relaunches are used.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'com_ui_goal_dismiss' })).toBeInTheDocument();
  });

  it('shows nothing without a goal, for a cleared goal or a new conversation', async () => {
    getGoal.mockResolvedValueOnce({ goal: null });
    const { container, rerender } = render(
      <GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />,
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(getGoal).toHaveBeenCalledTimes(1));
    expect(container).toBeEmptyDOMElement();

    getGoal.mockResolvedValue({ goal: goal({ status: 'cleared' }) });
    rerender(<GoalChip conversationId="convo-2" endpoint="agents" isSubmitting={false} />);
    await waitFor(() => expect(getGoal).toHaveBeenCalledWith('convo-2'));
    expect(container).toBeEmptyDOMElement();

    rerender(<GoalChip conversationId="new" endpoint="agents" isSubmitting={false} />);
    expect(getGoal).not.toHaveBeenCalledWith('new');
  });

  it('reads the goal again when a turn ends', async () => {
    getGoal.mockResolvedValue({ goal: null });
    const { rerender } = render(
      <GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={true} />,
      {
        wrapper: wrapper(),
      },
    );
    await waitFor(() => expect(getGoal).toHaveBeenCalledTimes(1));

    rerender(<GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />);

    await waitFor(() => expect(getGoal).toHaveBeenCalledTimes(2));
  });
});

describe('useGoalCommand', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('handles /goal and /goal clear without sending them, and lets a condition through', async () => {
    const getGoal = jest
      .spyOn(dataService, 'getConversationGoal')
      .mockResolvedValue({ goal: goal() });
    const clearGoal = jest
      .spyOn(dataService, 'clearConversationGoal')
      .mockResolvedValue({ goal: goal({ status: 'cleared' }) });
    const { result } = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });

    let handled = false;
    await act(async () => {
      handled = result.current('/goal clear');
    });
    expect(handled).toBe(true);
    await waitFor(() => expect(clearGoal).toHaveBeenCalledWith('convo-1'));

    await act(async () => {
      handled = result.current('/goal');
    });
    expect(handled).toBe(true);
    await waitFor(() => expect(getGoal).toHaveBeenCalledWith('convo-1'));

    expect(result.current('/goal make the build green')).toBe(false);
    expect(result.current('hello')).toBe(false);
  });

  it('tells how to set a goal when /goal has nothing to show, instead of swallowing it', async () => {
    const getGoal = jest
      .spyOn(dataService, 'getConversationGoal')
      .mockResolvedValue({ goal: null });
    const fresh = renderHook(() => useGoalCommand('new'), { wrapper: wrapper() });

    for (const text of ['/goal', '/goal ', '/goal clear']) {
      mockShowToast.mockClear();
      expect(fresh.result.current(text)).toBe(true);
      expect(mockShowToast).toHaveBeenCalledWith({ status: 'info', message: 'com_ui_goal_none' });
    }
    expect(getGoal).not.toHaveBeenCalled();

    mockShowToast.mockClear();
    const existing = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });
    await act(async () => {
      existing.result.current('/goal');
    });
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith({ status: 'info', message: 'com_ui_goal_none' }),
    );
  });

  it.each([
    ['active', 'com_ui_goal_active'],
    ['paused', 'com_ui_goal_status_paused'],
    ['waiting_for_human', 'com_ui_goal_status_waiting_for_human'],
    ['met', 'com_ui_goal_status_met'],
    ['impossible', 'com_ui_goal_status_impossible'],
    ['budget_exhausted', 'com_ui_goal_status_budget_exhausted'],
  ] as const)('answers /goal on a %s goal with its state and condition', async (status, label) => {
    jest.spyOn(dataService, 'getConversationGoal').mockResolvedValue({ goal: goal({ status }) });
    mockShowToast.mockClear();
    const { result } = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });

    await act(async () => {
      result.current('/goal');
    });

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith({
        status: 'info',
        message: `com_ui_goal_summary(${label},all tests pass)`,
      }),
    );
  });

  it('says the goal is stopped on /goal clear, or how to set one when there is none', async () => {
    const clearGoal = jest
      .spyOn(dataService, 'clearConversationGoal')
      .mockResolvedValueOnce({ goal: goal({ status: 'cleared' }) })
      .mockResolvedValueOnce({ goal: null });
    mockShowToast.mockClear();
    const { result } = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });

    await act(async () => {
      result.current('/goal clear');
    });
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenLastCalledWith({
        status: 'info',
        message: 'com_ui_goal_cleared(all tests pass)',
      }),
    );

    await act(async () => {
      result.current('/goal clear');
    });
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenLastCalledWith({
        status: 'info',
        message: 'com_ui_goal_none',
      }),
    );
    expect(clearGoal).toHaveBeenCalledTimes(2);
  });
});

describe('/goal turned off', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['the deployment has no goal block', {}, 'agents'],
    ['the deployment says enabled: false', { goalEnabled: false }, 'agents'],
    ['the chat is not with an agent', { goalEnabled: true }, 'openAI'],
  ])('shows no chip and reads no goal when %s', async (_label, config, endpoint) => {
    mockStartupConfig.current = config;
    const getGoal = jest
      .spyOn(dataService, 'getConversationGoal')
      .mockResolvedValue({ goal: goal() });

    const { container } = render(
      <GoalChip conversationId="convo-1" endpoint={endpoint} isSubmitting={false} />,
      { wrapper: wrapper() },
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(container).toBeEmptyDOMElement();
    expect(getGoal).not.toHaveBeenCalled();
  });
});

describe('useGoalCommandGate', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const renderGate = (props: { endpoint?: string; index?: number; blocked?: boolean } = {}) => {
    const submit = jest.fn((_data: { text: string }): false | void =>
      props.blocked ? false : undefined,
    );
    const methods = { reset: jest.fn() };
    const { result } = renderHook(
      () =>
        useGoalCommandGate({
          conversationId: 'convo-1',
          endpoint: props.endpoint ?? 'agents',
          index: props.index ?? 0,
          blocked: props.blocked ?? false,
          methods,
          submit,
        }),
      { wrapper: wrapper() },
    );
    return { gate: result, submit, methods };
  };

  it('reads the goal on /goal and starts no turn when goals are on', async () => {
    const getGoal = jest
      .spyOn(dataService, 'getConversationGoal')
      .mockResolvedValue({ goal: goal() });
    const { gate, submit, methods } = renderGate();

    await act(async () => {
      gate.current({ text: '/goal' });
    });

    expect(submit).not.toHaveBeenCalled();
    expect(methods.reset).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(getGoal).toHaveBeenCalledWith('convo-1'));
  });

  it.each([
    ['the deployment has no goal block', {}, {}],
    ['the deployment says enabled: false', { goalEnabled: false }, {}],
    ['the chat is not with an agent', { goalEnabled: true }, { endpoint: 'openAI' }],
    ['the composer is not the primary one', { goalEnabled: true }, { index: 1 }],
  ])('sends /goal as typed when %s', (_label, config, props) => {
    mockStartupConfig.current = config;
    const getGoal = jest.spyOn(dataService, 'getConversationGoal');
    const clearGoal = jest.spyOn(dataService, 'clearConversationGoal');
    const { gate, submit, methods } = renderGate(props);

    gate.current({ text: '/goal' });
    gate.current({ text: '/goal clear' });

    expect(submit.mock.calls).toEqual([[{ text: '/goal' }], [{ text: '/goal clear' }]]);
    expect(methods.reset).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
    expect(getGoal).not.toHaveBeenCalled();
    expect(clearGoal).not.toHaveBeenCalled();
  });

  it('lets the composer refuse first: a blocked composer runs no /goal command', () => {
    const clearGoal = jest.spyOn(dataService, 'clearConversationGoal');
    const { gate, submit, methods } = renderGate({ blocked: true });

    expect(gate.current({ text: '/goal clear' })).toBe(false);

    expect(submit).toHaveBeenCalledWith({ text: '/goal clear' });
    expect(methods.reset).not.toHaveBeenCalled();
    expect(clearGoal).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
  });
});

describe('/goal commands that fail', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const failed = { status: 'error', message: 'com_ui_goal_command_failed' };

  it('says so when /goal cannot read the goal', async () => {
    jest.spyOn(dataService, 'getConversationGoal').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });

    await act(async () => {
      result.current('/goal');
    });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(failed));
  });

  it('says so when /goal clear cannot stop the goal', async () => {
    jest.spyOn(dataService, 'clearConversationGoal').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useGoalCommand('convo-1'), { wrapper: wrapper() });

    await act(async () => {
      result.current('/goal clear');
    });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(failed));
  });

  it('says so when the Stop button cannot stop the goal', async () => {
    jest.spyOn(dataService, 'getConversationGoal').mockResolvedValue({ goal: goal() });
    jest.spyOn(dataService, 'clearConversationGoal').mockRejectedValue(new Error('offline'));
    render(<GoalChip conversationId="convo-1" endpoint="agents" isSubmitting={false} />, {
      wrapper: wrapper(),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'com_ui_goal_stop' }));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(failed));
  });
});
