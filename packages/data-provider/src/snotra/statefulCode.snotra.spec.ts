import {
  resolveAgentStatefulCodeEnvironments,
  resolveNewAgentStatefulCodeEnvironment,
} from './statefulCode';
import { snotraConfigSchema } from './config';

/** Feature sre-espace-persistant: `agent-user` only for the agents librechat.yaml lists. */
describe('snotra.statefulCode', () => {
  it('keeps the agents it is given', () => {
    const parsed = snotraConfigSchema.parse({
      statefulCode: { agentUserAgentIds: ['agent_sre'] },
    });
    expect(parsed.statefulCode).toEqual({ agentUserAgentIds: ['agent_sre'] });
  });

  it('refuses an empty list, an empty id or an unknown key', () => {
    const refused = [
      { statefulCode: { agentUserAgentIds: [] } },
      { statefulCode: { agentUserAgentIds: [''] } },
      { statefulCode: { agentUserAgentIds: ['a'], defaultEnvironment: 'conversation' } },
    ];
    for (const config of refused) {
      expect(snotraConfigSchema.safeParse(config).success).toBe(false);
    }
  });
});

describe('resolveAgentStatefulCodeEnvironments', () => {
  const everyScope = ['user', 'agent-user', 'conversation'] as const;

  it('offers agent-user to a listed agent only', () => {
    expect(resolveAgentStatefulCodeEnvironments(everyScope, 'agent_sre', ['agent_sre'])).toEqual([
      'user',
      'agent-user',
      'conversation',
    ]);
    expect(resolveAgentStatefulCodeEnvironments(everyScope, 'agent_other', ['agent_sre'])).toEqual([
      'user',
      'conversation',
    ]);
  });

  it('never offers agent-user to an agent not saved yet', () => {
    expect(resolveAgentStatefulCodeEnvironments(everyScope, undefined, ['agent_sre'])).toEqual([
      'user',
      'conversation',
    ]);
  });

  it('keeps the deployment list when no agent is reserved', () => {
    expect(resolveAgentStatefulCodeEnvironments(everyScope, undefined, undefined)).toEqual([
      'user',
      'agent-user',
      'conversation',
    ]);
  });

  it('never adds a scope the deployment does not allow', () => {
    expect(
      resolveAgentStatefulCodeEnvironments(['conversation'], 'agent_sre', ['agent_sre']),
    ).toEqual(['conversation']);
  });
});

describe('resolveNewAgentStatefulCodeEnvironment', () => {
  const allowed = ['conversation', 'agent-user'] as const;

  it('keeps a new agent in conversation when agent-user is reserved, whatever the preference', () => {
    expect(resolveNewAgentStatefulCodeEnvironment('user', allowed, ['agent_sre'])).toBe(
      'conversation',
    );
    expect(resolveNewAgentStatefulCodeEnvironment('agent-user', allowed, ['agent_sre'])).toBe(
      'conversation',
    );
  });

  it('gives agent-user, as upstream does, when no agent is reserved', () => {
    expect(resolveNewAgentStatefulCodeEnvironment('user', allowed, undefined)).toBe('agent-user');
  });
});
