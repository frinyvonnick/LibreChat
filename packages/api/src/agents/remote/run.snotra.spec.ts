import type { ToolExecuteBatchRequest, ToolExecuteResult } from '@librechat/agents';
import type { RemoteAgentServices, RemoteToolContext } from './ports';
import type { RemoteRunSetup } from './setup';
import type { RemoteRunStep } from './run';
import { createToolExecuteHandler } from '../handlers';
import { createRemoteToolOptions } from './run';

/**
 * Fork (snotra): the OpenAI-compatible and Responses routes both run tools through the options of
 * `createRemoteToolOptions`, so a tool of the PC unchecked for the calling agent is refused there
 * too, before anything loads. The run tools pair would otherwise be created on request alone.
 */
const parent = { id: 'ordinateur', provider: 'openAI' } as RemoteRunStep['agent'];
const restricted = {
  id: 'coder-leger',
  provider: 'openAI',
  tool_options: {
    bash_tool: { enabled: false },
    run_tools_with_bash: { enabled: false },
    run_tools_with_code: { enabled: false },
  },
} as unknown as RemoteRunStep['agent'];

function remoteOptions() {
  const services = {
    user: { id: 'user-1', role: 'USER' },
    appConfig: {},
    isGranted: () => true,
    isTemporary: () => false,
    loadTools: jest.fn(async () => ({ loadedTools: [] })),
    enrichTools: jest.fn(({ result }) => result),
    provisionFiles: jest.fn(),
  } as unknown as jest.Mocked<RemoteAgentServices>;
  const contexts = new Map<string, RemoteToolContext>([
    ['ordinateur', { agent: parent } as RemoteToolContext],
    ['coder-leger', { agent: restricted } as RemoteToolContext],
  ]);
  const step = {
    runId: 'run-1',
    agent: parent,
    principal: { userId: 'user-1', tenantId: 'tenant-1' },
    execution: { signal: new AbortController().signal, track: (write: unknown) => write },
    executionContext: { unattended: false },
    conversationId: 'conversation-1',
    requestBody: { messageId: 'run-1' },
    setup: {
      primaryConfig: { id: 'ordinateur', model: 'gpt-4' },
      runAgents: [{ id: 'ordinateur' }],
      agentToolContexts: contexts,
      getToolContext: (agentId: string | undefined) =>
        contexts.get(agentId ?? 'ordinateur') ?? contexts.get('ordinateur'),
    } as unknown as RemoteRunSetup,
    logPrefix: '[Test]',
  } as unknown as RemoteRunStep;
  const options = createRemoteToolOptions(step, jest.fn(), services, {
    getSkillToolDeps: () => ({}),
  });
  return { options, services };
}

describe('a withdrawn tool of the PC on the remote routes', () => {
  it('is refused to the restricted subagent and left to its parent', () => {
    const { options } = remoteOptions();
    const call = { id: 'call-1', name: 'run_tools_with_bash', args: {} };

    expect(options.refuseToolCall?.(call, 'coder-leger')).toMatchObject({
      toolCallId: 'call-1',
      status: 'error',
    });
    expect(options.refuseToolCall?.(call, 'ordinateur')).toBeUndefined();
  });

  it.each(['bash_tool', 'run_tools_with_bash', 'run_tools_with_code'])(
    'refuses an invented %s call without loading anything',
    async (name) => {
      const { options, services } = remoteOptions();
      const handler = createToolExecuteHandler(options);

      const results = await new Promise<ToolExecuteResult[]>((resolve, reject) => {
        void handler.handle('on_tool_execute', {
          agentId: 'coder-leger',
          toolCalls: [{ id: 'call-2', name, args: { command: 'ls' } }],
          resolve,
          reject,
        } as ToolExecuteBatchRequest);
      });

      expect(results).toEqual([expect.objectContaining({ toolCallId: 'call-2', status: 'error' })]);
      expect(services.loadTools).not.toHaveBeenCalled();
    },
  );
});
