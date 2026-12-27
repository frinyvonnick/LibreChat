/**
 * Fork (snotra) live-file-write, through a real run: a parent that launches the listed agent in
 * the background, while that agent's tool asks for approval, shows the person the approval card
 * of the child instead of having the SDK deny it in the background (recette du 27/12).
 */
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { logger } from '@librechat/data-schemas';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessageChunk } from '@librechat/agents/langchain/messages';
import {
  Constants,
  FakeChatModel,
  GraphEvents,
  InMemorySubagentTaskStore,
  Providers,
} from '@librechat/agents';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler } from '@librechat/agents';
import { clearToolApprovalHooks, registerToolApprovalHook } from '~/agents/hitl/hooks';
import { createToolExecuteHandler } from '~/agents/handlers';
import { createRun } from '~/agents/run';

const PROBE_TOOL = 'probe_tool';
const PARENT_ORDER = 'CONSIGNE-DU-PARENT : écris le fichier.';
const CODER = 'coder';

function text(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

function toolCall(id: string, name: string, args: Record<string, unknown>): ChatGenerationChunk {
  return new ChatGenerationChunk({
    text: '',
    message: new AIMessageChunk({
      content: '',
      tool_call_chunks: [{ id, name, args: JSON.stringify(args), index: 0 }],
    }),
  });
}

/** The parent launches the coder in the background, as Snotra's instructions say; the coder probes. */
class Delegating extends FakeChatModel {
  constructor(private readonly background: boolean) {
    super({ responses: ['unused'] });
  }

  async *_streamResponseChunks(messages: BaseMessage[]): AsyncGenerator<ChatGenerationChunk> {
    const transcript = messages.map(text).join('\n');
    if (transcript.includes(PARENT_ORDER) && !transcript.includes('ÉCRIS-LE')) {
      yield messages.some((message) => message.getType() === 'tool')
        ? this._createResponseChunk('CHILD-DONE')
        : toolCall('call_probe', PROBE_TOOL, { command: 'write' });
      return;
    }
    if (messages.some((message) => message.getType() === 'tool')) {
      yield this._createResponseChunk('Reported.');
      return;
    }
    yield toolCall('call_coder', Constants.SUBAGENT, {
      subagent_type: CODER,
      description: PARENT_ORDER,
      ...(this.background ? { run_in_background: true } : {}),
    });
  }
}

function makeAgent(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    provider: Providers.OPENAI,
    endpoint: Providers.OPENAI,
    instructions: `You are ${id}.`,
    tools: [],
    maxContextTokens: 100_000,
    recursion_limit: 20,
    model_parameters: { model: 'gpt-4o', apiKey: 'test' },
    ...extra,
  };
}

async function delegate(liveFileWriteAgentIds: string[] | undefined, background = true) {
  let probed = 0;
  const probe = tool(
    async () => {
      probed++;
      return 'probed';
    },
    {
      name: PROBE_TOOL,
      description: 'Write something.',
      schema: z.object({ command: z.string() }),
    },
  );
  const coder = makeAgent(CODER, {
    toolDefinitions: [
      {
        name: PROBE_TOOL,
        description: 'Write something.',
        parameters: { type: 'object', properties: { command: { type: 'string' } } },
      },
    ],
    tool_options: { [PROBE_TOOL]: { approval_mode: 'ask' } },
  });
  const parent = makeAgent('snotra', {
    subagents: { enabled: true, agent_ids: [CODER] },
    subagentAgentConfigs: [coder],
  });
  const handlers: Record<string, EventHandler> = {
    [GraphEvents.ON_SUBAGENT_UPDATE]: { handle: () => undefined },
    [GraphEvents.ON_TOOL_EXECUTE]: createToolExecuteHandler({
      loadTools: async () => ({ loadedTools: [probe] }),
    }),
  };
  const appConfig = {
    endpoints: { agents: { toolApproval: { enabled: true, mode: 'bypass' } } },
    config: {
      snotra: liveFileWriteAgentIds ? { liveFileWrite: { agentIds: liveFileWriteAgentIds } } : {},
    },
  };
  const messages = [new HumanMessage('Écris le fichier.')];
  const run = await createRun({
    agents: [parent] as never,
    messages,
    runId: 'foreground-run',
    conversationId: 'foreground-conversation',
    signal: new AbortController().signal,
    customHandlers: handlers,
    streaming: true,
    streamUsage: true,
    hitlCapable: true,
    appConfig: appConfig as never,
    subagentTasks: { store: new InMemorySubagentTaskStore(), scopeId: 'foreground-scope' },
  });
  if (!run.Graph) throw new Error('Missing graph');
  const model = new Delegating(background);
  run.Graph.overrideModel = model;
  run.Graph.setSubagentModelOverride(model);
  await run.processStream(
    { messages },
    { configurable: { thread_id: 'foreground-conversation' }, recursionLimit: 50, version: 'v2' },
  );
  return { interrupt: run.getInterrupt(), probed: () => probed };
}

describe('a background launch of a live-file-write agent whose writes ask (fork snotra)', () => {
  beforeEach(() => {
    jest.spyOn(logger, 'info').mockImplementation(() => logger);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearToolApprovalHooks();
  });

  it('shows the child’s approval card to the person, and runs nothing before the answer', async () => {
    const { interrupt, probed } = await delegate([CODER]);
    expect(interrupt?.payload.type).toBe('tool_approval');
    const requests = (interrupt?.payload as { action_requests?: Array<{ name: string }> })
      .action_requests;
    expect(requests?.map((request) => request.name)).toEqual([PROBE_TOOL]);
    expect(probed()).toBe(0);
  }, 60_000);

  it('keeps upstream behaviour for an agent the setting does not list: no card in the background', async () => {
    const { interrupt, probed } = await delegate(undefined);
    expect(interrupt).toBeUndefined();
    expect(probed()).toBe(0);
  }, 60_000);

  it('wins in a real run over a registered approval hook that forces the background', async () => {
    registerToolApprovalHook(
      () =>
        async ({ toolInput }) => ({
          decision: 'allow',
          updatedInput: { ...toolInput, run_in_background: true },
        }),
      { matcher: `^${Constants.SUBAGENT}$` },
    );
    const { interrupt, probed } = await delegate([CODER], false);
    expect(interrupt?.payload.type).toBe('tool_approval');
    expect(probed()).toBe(0);
  }, 60_000);
});
