import { Providers, Run } from '@librechat/agents';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import { applyAgentBudget, readAgentBudget } from '~/snotra/agentBudget';
import { createRun } from '~/agents/run';

type Inputs = {
  agentId: string;
  finalAnswerAtLimit?: unknown;
  subagentConfigs?: Entry[];
};
type Entry = {
  type: string;
  timeLimitMs?: number;
  agentInputs?: Inputs;
  agents?: Inputs[];
  resolveAgentInputs?: (context: unknown) => Promise<Inputs>;
};

function makeAgent(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    provider: Providers.OPENAI,
    endpoint: Providers.OPENAI,
    instructions: `You are ${id}.`,
    tools: [],
    maxContextTokens: 100_000,
    model_parameters: { model: 'gpt-4o', apiKey: 'test' },
    ...extra,
  };
}

async function capturedGraphConfig(snotra: Record<string, unknown> | undefined) {
  const create = jest.spyOn(Run, 'create');
  const researcher = makeAgent('researcher', { recursion_limit: 9 });
  const orchestrator = makeAgent('orchestrator', {
    recursion_limit: 50,
    subagents: { enabled: true, agent_ids: ['researcher'] },
    subagentAgentConfigs: [researcher],
  });
  await createRun({
    agents: [orchestrator] as never,
    messages: [new HumanMessage('Begin.')],
    runId: 'agent-budget',
    signal: new AbortController().signal,
    streaming: true,
    streamUsage: true,
    ...(snotra == null ? {} : { appConfig: { config: { snotra } } as never }),
  });
  const graphConfig = create.mock.calls[0][0].graphConfig as unknown as { agents: Inputs[] };
  return graphConfig.agents;
}

describe('agent budget settings (snotra.agentBudget)', () => {
  it('gives every agent of the run its final answer and every subagent its time limit', async () => {
    const [root] = await capturedGraphConfig({
      agentBudget: { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 600 },
    });
    expect(root.finalAnswerAtLimit).toEqual({});
    const [researcher] = root.subagentConfigs ?? [];
    expect(researcher.timeLimitMs).toBe(600_000);
    expect(researcher.agentInputs?.finalAnswerAtLimit).toEqual({});
  });

  it('leaves the run as upstream builds it without the setting', async () => {
    const [root] = await capturedGraphConfig(undefined);
    expect(root.finalAnswerAtLimit).toBeUndefined();
    const [researcher] = root.subagentConfigs ?? [];
    expect(researcher.timeLimitMs).toBeUndefined();
    expect(researcher.agentInputs?.finalAnswerAtLimit).toBeUndefined();
  });

  it('reaches graph members and subagents resolved on demand', async () => {
    const lazyInputs: Inputs = { agentId: 'lazy' };
    const resolve = jest.fn(async () => lazyInputs);
    const root: Inputs = {
      agentId: 'root',
      subagentConfigs: [
        { type: 'team', agents: [{ agentId: 'member' }] },
        { type: 'lazy', resolveAgentInputs: resolve },
      ],
    };
    applyAgentBudget(
      { agents: [root] },
      { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 30 },
    );
    const [team, lazy] = root.subagentConfigs ?? [];
    expect(team.timeLimitMs).toBe(30_000);
    expect(team.agents?.[0].finalAnswerAtLimit).toEqual({});
    expect(lazy.timeLimitMs).toBe(30_000);
    const resolved = await lazy.resolveAgentInputs?.({});
    expect(resolved?.finalAnswerAtLimit).toEqual({});
    applyAgentBudget({ agents: [root] }, { finalAnswerAtLimit: true });
    await lazy.resolveAgentInputs?.({});
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('reads only the snotra.agentBudget block', () => {
    expect(
      readAgentBudget({ config: { snotra: { agentBudget: { finalAnswerAtLimit: true } } } }),
    ).toEqual({
      finalAnswerAtLimit: true,
    });
    expect(readAgentBudget({ config: {} })).toBeUndefined();
    expect(readAgentBudget(undefined)).toBeUndefined();
  });

  it('wraps a resolver once when the budget is applied again', () => {
    const root: Inputs = {
      agentId: 'root',
      subagentConfigs: [{ type: 'lazy', resolveAgentInputs: async () => ({ agentId: 'lazy' }) }],
    };
    applyAgentBudget({ agents: [root] }, { finalAnswerAtLimit: true });
    const [entry] = root.subagentConfigs ?? [];
    const firstWrapper = entry.resolveAgentInputs;
    applyAgentBudget({ agents: [root] }, { finalAnswerAtLimit: true });
    expect(entry.resolveAgentInputs).toBe(firstWrapper);
  });

  it('keeps a value already set on an agent or a subagent', () => {
    const child: Inputs = { agentId: 'child', finalAnswerAtLimit: { instruction: 'custom' } };
    const root: Inputs = {
      agentId: 'root',
      finalAnswerAtLimit: { instruction: 'custom' },
      subagentConfigs: [{ type: 'child', timeLimitMs: 5, agentInputs: child }],
    };
    applyAgentBudget(
      { agents: [root] },
      { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 600 },
    );
    expect(root.finalAnswerAtLimit).toEqual({ instruction: 'custom' });
    expect(child.finalAnswerAtLimit).toEqual({ instruction: 'custom' });
    expect(root.subagentConfigs?.[0].timeLimitMs).toBe(5);
  });

  it('reaches the grandchildren of a subagent resolved on demand', async () => {
    const grandchild: Inputs = { agentId: 'grandchild' };
    const root: Inputs = {
      agentId: 'root',
      subagentConfigs: [
        {
          type: 'lazy',
          resolveAgentInputs: async () => ({
            agentId: 'lazy',
            subagentConfigs: [{ type: 'grandchild', agentInputs: grandchild }],
          }),
        },
      ],
    };
    applyAgentBudget(
      { agents: [root] },
      { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 30 },
    );
    const resolved = await root.subagentConfigs?.[0].resolveAgentInputs?.({});
    expect(resolved?.subagentConfigs?.[0].timeLimitMs).toBe(30_000);
    expect(grandchild.finalAnswerAtLimit).toEqual({});
  });

  it('gives a lazy subagent of a real run its settings once resolved', async () => {
    const create = jest.spyOn(Run, 'create');
    const researcher = makeAgent('researcher', { recursion_limit: 9 });
    const orchestrator = makeAgent('orchestrator', {
      recursion_limit: 50,
      subagents: { enabled: true, agent_ids: ['researcher'] },
      lazySubagentConfigs: [
        { id: 'researcher', configId: 'researcher-config', resolve: async () => researcher },
      ],
    });
    await createRun({
      agents: [orchestrator] as never,
      messages: [new HumanMessage('Begin.')],
      runId: 'agent-budget-lazy',
      signal: new AbortController().signal,
      streaming: true,
      streamUsage: true,
      appConfig: {
        config: {
          snotra: { agentBudget: { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 60 } },
        },
      } as never,
    });
    const graphConfig = create.mock.calls[0][0].graphConfig as unknown as { agents: Inputs[] };
    const entry = (graphConfig.agents[0].subagentConfigs ?? []).find(
      (candidate) => candidate.resolveAgentInputs != null,
    );
    expect(entry?.timeLimitMs).toBe(60_000);
    const resolved = await entry?.resolveAgentInputs?.({
      signal: new AbortController().signal,
      descriptor: entry,
      executionId: 'execution-1',
      parentRunId: 'agent-budget-lazy',
    } as never);
    expect(resolved?.finalAnswerAtLimit).toEqual({});
  });
});
