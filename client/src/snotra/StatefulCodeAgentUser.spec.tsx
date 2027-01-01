/** @jest-environment jsdom */
/**
 * Fork (snotra) sre-espace-persistant: the agent builder keeps a new agent in `conversation` when
 * `agent-user` is reserved (`snotra.statefulCode.agentUserAgentIds`, sent as
 * `statefulCodeAgentUserAgentIds` in the startup config), and offers `agent-user` to a listed
 * agent only. The account default never offers it either: it applies to new agents.
 */
import userEvent from '@testing-library/user-event';
import { FormProvider, useForm } from 'react-hook-form';
import { render, screen } from '@testing-library/react';
import type { AgentForm } from '~/common';
import StatefulWorkspaceDefault from '~/components/Nav/Settings/StatefulWorkspaceDefault';
import CodeSettings from '~/components/SidePanel/Agents/Code/Settings';

const LISTED_AGENT_ID = 'agent_sre';
/** `undefined` while the startup config loads. */
let mockStartupConfig: { statefulCodeAgentUserAgentIds?: string[] } | undefined;

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: jest.fn() }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useAuthContext: () => ({ user: {} }),
  useGetAgentsConfig: () => ({
    agentsConfig: {
      capabilities: ['stateful_code_sessions'],
      statefulCodeSessions: { allowedEnvironments: ['agent-user', 'conversation'] },
    },
  }),
}));

jest.mock('~/data-provider', () => ({
  useCodeEnvironmentStatusQueries: () => [],
  useGetStartupConfig: () => ({ data: mockStartupConfig }),
  useGetUserQuery: () => ({ data: { personalization: {} } }),
  useUpdateUserPreferencesMutation: () => ({ mutate: jest.fn(), isLoading: false }),
}));

function AgentCodeForm({ agentId }: { agentId: string }) {
  const methods = useForm<AgentForm>({
    defaultValues: { id: agentId, execute_code: true, stateful_code_sessions: false },
  });
  return (
    <FormProvider {...methods}>
      <CodeSettings />
      <output data-testid="environment">{methods.watch('stateful_code_environment')}</output>
    </FormProvider>
  );
}

const agentUserOption = () =>
  screen.queryByRole('option', { name: 'com_ui_stateful_code_environment_agent_user' });

beforeEach(() => {
  mockStartupConfig = { statefulCodeAgentUserAgentIds: [LISTED_AGENT_ID] };
});

describe('agent-user in the agent builder', () => {
  it('keeps a new agent in conversation when it turns stateful sessions on', async () => {
    render(<AgentCodeForm agentId="" />);
    await userEvent.click(screen.getByTestId('stateful-code-sessions'));

    expect(screen.getByTestId('environment')).toHaveTextContent('conversation');
    await userEvent.click(screen.getByTestId('stateful-code-environment'));
    expect(agentUserOption()).not.toBeInTheDocument();
  });

  it('keeps an agent outside the list from choosing agent-user', async () => {
    render(<AgentCodeForm agentId="agent_other" />);
    await userEvent.click(screen.getByTestId('stateful-code-sessions'));
    await userEvent.click(screen.getByTestId('stateful-code-environment'));

    expect(agentUserOption()).not.toBeInTheDocument();
  });

  it('offers agent-user to the listed agent', async () => {
    render(<AgentCodeForm agentId={LISTED_AGENT_ID} />);
    await userEvent.click(screen.getByTestId('stateful-code-sessions'));
    await userEvent.click(screen.getByTestId('stateful-code-environment'));

    expect(agentUserOption()).toBeInTheDocument();
    expect(agentUserOption()).not.toHaveAttribute('aria-disabled', 'true');
  });
});

describe('agent-user in the account default', () => {
  it('starts on conversation and never offers agent-user', async () => {
    render(<StatefulWorkspaceDefault />);
    const trigger = screen.getByTestId('default-stateful-workspace');

    expect(trigger).toHaveTextContent('com_ui_stateful_code_environment_conversation');
    await userEvent.click(trigger);
    expect(agentUserOption()).not.toBeInTheDocument();
  });
});

describe('agent-user while the startup config loads', () => {
  it('offers agent-user to no agent, and keeps a new agent in conversation', async () => {
    mockStartupConfig = undefined;
    render(<AgentCodeForm agentId={LISTED_AGENT_ID} />);
    await userEvent.click(screen.getByTestId('stateful-code-sessions'));

    expect(screen.getByTestId('environment')).toHaveTextContent('conversation');
    await userEvent.click(screen.getByTestId('stateful-code-environment'));
    expect(agentUserOption()).not.toBeInTheDocument();
  });

  it('offers agent-user again once loaded without any reservation', async () => {
    mockStartupConfig = {};
    render(<AgentCodeForm agentId="" />);
    await userEvent.click(screen.getByTestId('stateful-code-sessions'));

    expect(screen.getByTestId('environment')).toHaveTextContent('agent-user');
  });
});
