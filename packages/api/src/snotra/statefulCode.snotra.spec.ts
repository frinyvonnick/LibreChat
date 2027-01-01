/**
 * Fork (snotra) sre-espace-persistant: `agent-user` is reserved to the agents of
 * `snotra.statefulCode.agentUserAgentIds`. An agent outside the list is neither saved nor run in
 * that scope, whatever the deployment's `allowedEnvironments` says.
 */
import { Tools } from 'librechat-data-provider';
import type { Response } from 'express';
import type { AgentCodeRouteAgent } from '../code/agent';
import { prepareAgentWorkspaceUpdate, validateStatefulCodeEnvironment } from '../agents/workspace';
import { resolveAgentCodeFlags, withRequestCodeInputs } from '../code/agent';
import { createUserPreferencesHandler } from '../user/preferences';

const LISTED_AGENT_ID = 'agent_sre';
const OTHER_AGENT_ID = 'agent_other';

const config = {
  endpoints: {
    agents: { statefulCodeSessions: { allowedEnvironments: ['agent-user', 'conversation'] } },
  },
  config: { snotra: { statefulCode: { agentUserAgentIds: [LISTED_AGENT_ID] } } },
} as unknown as Parameters<typeof validateStatefulCodeEnvironment>[0];

const notAllowed = {
  ok: false,
  error: { code: 'code_environment_not_allowed', details: { environment: 'agent-user' } },
};

describe('saving an agent in agent-user', () => {
  it('refuses a new agent, which has no id in the list yet', () => {
    expect(
      validateStatefulCodeEnvironment(config, { enabled: true, environment: 'agent-user' }),
    ).toEqual(notAllowed);
  });

  it('refuses an agent outside the list and accepts a listed one', () => {
    expect(
      validateStatefulCodeEnvironment(config, {
        enabled: true,
        environment: 'agent-user',
        agentId: OTHER_AGENT_ID,
      }),
    ).toEqual(notAllowed);
    expect(
      validateStatefulCodeEnvironment(config, {
        enabled: true,
        environment: 'agent-user',
        agentId: LISTED_AGENT_ID,
      }),
    ).toEqual({ ok: true });
  });

  it('leaves conversation to every agent', () => {
    expect(
      validateStatefulCodeEnvironment(config, {
        enabled: true,
        environment: 'conversation',
        agentId: OTHER_AGENT_ID,
      }),
    ).toEqual({ ok: true });
  });

  it('keeps agent-user open to all when the yaml lists no agent', () => {
    const withoutList = { ...config, config: {} } as typeof config;
    expect(
      validateStatefulCodeEnvironment(withoutList, { enabled: true, environment: 'agent-user' }),
    ).toEqual({ ok: true });
  });

  it('reads the id of the agent being updated', () => {
    const change = { stateful_code_sessions: true, stateful_code_environment: 'agent-user' };
    const current = { tools: [Tools.execute_code], stateful_code_sessions: true };
    expect(
      prepareAgentWorkspaceUpdate(config, change, change, { ...current, id: OTHER_AGENT_ID }),
    ).toEqual(notAllowed);
    expect(
      prepareAgentWorkspaceUpdate(config, change, change, { ...current, id: LISTED_AGENT_ID }).ok,
    ).toBe(true);
  });
});

describe('running an agent in agent-user', () => {
  const agent = (id: string): AgentCodeRouteAgent => ({
    id,
    tools: [Tools.execute_code],
    stateful_code_sessions: true,
    stateful_code_environment: 'agent-user',
  });
  const request = (id: string) => ({
    req: { body: {}, user: { id: 'user-1' } as never, config: config as never },
    agent: agent(id),
    codeExecutionAvailable: true,
    statefulSessionsAvailable: true,
    allowedStatefulCodeEnvironments: ['agent-user', 'conversation'] as const,
  });

  it('refuses an agent saved in agent-user before the list left it out', () => {
    expect(() => resolveAgentCodeFlags(withRequestCodeInputs(request(OTHER_AGENT_ID)))).toThrow(
      'Stateful code environment is not allowed by this deployment: agent-user',
    );
  });

  it('runs a listed agent in agent-user', () => {
    expect(resolveAgentCodeFlags(withRequestCodeInputs(request(LISTED_AGENT_ID)))).toMatchObject({
      statefulSessions: true,
      statefulCodeEnvironment: 'agent-user',
    });
  });

  it('refuses nothing to an agent that runs no stateful code', () => {
    const stateless = { ...request(OTHER_AGENT_ID), statefulSessionsAvailable: false };
    expect(resolveAgentCodeFlags(withRequestCodeInputs(stateless)).statefulSessions).toBe(false);
  });

  it('runs the listed agent as a parallel node, whose id carries a ____N suffix', () => {
    expect(
      resolveAgentCodeFlags(withRequestCodeInputs(request(`${LISTED_AGENT_ID}____1`))),
    ).toMatchObject({ statefulSessions: true, statefulCodeEnvironment: 'agent-user' });
    expect(() =>
      resolveAgentCodeFlags(withRequestCodeInputs(request(`${OTHER_AGENT_ID}____1`))),
    ).toThrow('Stateful code environment is not allowed by this deployment: agent-user');
  });
});

describe('agent-user as the account default', () => {
  const save = async (requestConfig: unknown, statefulCodeEnvironment: string) => {
    const updateStatefulCodeEnvironment = jest.fn().mockResolvedValue({
      personalization: { statefulCodeEnvironment },
    });
    const handler = createUserPreferencesHandler({ updateStatefulCodeEnvironment });
    interface RecordedResponse {
      statusCode: number;
      status: jest.Mock<RecordedResponse, [number]>;
      json: jest.Mock<RecordedResponse, []>;
    }
    const response: RecordedResponse = {
      statusCode: 200,
      status: jest.fn((statusCode: number) => {
        response.statusCode = statusCode;
        return response;
      }),
      json: jest.fn(() => response),
    };
    await handler(
      {
        body: { statefulCodeEnvironment },
        user: { id: 'user-1' },
        config: requestConfig,
      } as unknown as Parameters<typeof handler>[0],
      response as unknown as Response,
    );
    return { statusCode: response.statusCode, updateStatefulCodeEnvironment };
  };

  it('refuses agent-user when the yaml reserves it, since the default applies to new agents', async () => {
    const refused = await save(config, 'agent-user');
    expect(refused.statusCode).toBe(403);
    expect(refused.updateStatefulCodeEnvironment).not.toHaveBeenCalled();
    expect((await save(config, 'conversation')).statusCode).toBe(200);
  });

  it('keeps agent-user as a default when the yaml lists no agent', async () => {
    expect((await save({ ...config, config: {} }, 'agent-user')).statusCode).toBe(200);
  });
});
