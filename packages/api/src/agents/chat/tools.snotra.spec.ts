import type { ChatToolsRun, ChatToolsDeps, ChatToolContext } from './tools';
import type { InitializedAgent } from '~/agents/initialize';
import type { TurnScope } from '~/agents/scope';
import { user, config, makeAgent, makeConfig } from './__tests__/helpers/agents';
import { makeRunFiles } from './__tests__/helpers/host';
import { createChatTools } from './tools';

/**
 * Fork (snotra): the refusal of a withdrawn tool of the PC reads the agent that makes the call,
 * so a restricted subagent stays restricted under a parent that has every tool.
 */
function setup() {
  const req: TurnScope = { user, config, body: { conversationId: 'convo-1' } };
  let primary: InitializedAgent | undefined;
  const run: ChatToolsRun<ChatToolContext> = {
    req,
    signal: new AbortController().signal,
    streamId: 'stream-1',
    conversationId: 'convo-1',
    appConfig: config,
    requestBody: () => req.body,
    primaryConfig: () => {
      if (primary == null) throw new Error('primary read before it exists');
      return primary;
    },
    codeRouting: () => undefined,
  };
  const deps: ChatToolsDeps<ChatToolContext> = {
    createArtifactToolEnd: () => jest.fn(async () => undefined),
    loadForExecution: jest.fn(async () => ({ loadedTools: [] })),
    enrichLoaded: jest.fn(({ result }) => result),
    getActionObserver: () => undefined,
    getDetachedActions: () => undefined,
    createProvisionFiles: () => jest.fn(async () => undefined),
    persistBackgroundCodeResult: undefined,
    backgroundCompletion: { persist: jest.fn(async () => true), claim: jest.fn() },
    emitAttachment: jest.fn(),
    emitPtcProgress: jest.fn(),
    skillTools: {},
    primer: {
      getAuthHeaders: jest.fn(async () => ({})),
      digestFile: jest.fn(async () => null),
      recordImport: jest.fn(async () => undefined),
    },
    createRunFiles: ({ contexts }) => makeRunFiles(contexts).bindings,
    publishTaskActivity: jest.fn(async () => undefined),
  };
  const tools = createChatTools(run, deps);
  const bind = async () => {
    primary = makeConfig(makeAgent('ordinateur'));
    await tools.bindRunFiles({ agents: [primary] });
  };
  return { tools, bind };
}

describe('the refusal of a withdrawn tool of the PC in a chat run', () => {
  it('refuses the command to the restricted subagent and lets the parent run it', async () => {
    const { tools, bind } = setup();
    tools.agentToolContexts.set('ordinateur', { agent: makeAgent('ordinateur') });
    tools.agentToolContexts.set('coder-leger', {
      agent: { ...makeAgent('coder-leger'), tool_options: { bash_tool: { enabled: false } } },
    });
    await bind();
    const call = { id: 'call-1', name: 'bash_tool', args: { command: 'npm test' } };

    expect(tools.toolExecuteOptions.refuseToolCall?.(call, 'coder-leger')).toMatchObject({
      toolCallId: 'call-1',
      status: 'error',
    });
    expect(tools.toolExecuteOptions.refuseToolCall?.(call, 'ordinateur')).toBeUndefined();
  });
});
