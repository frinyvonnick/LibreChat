import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessageChunk } from '@librechat/agents/langchain/messages';
import { Constants, FakeChatModel, GraphEvents, Providers } from '@librechat/agents';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler } from '@librechat/agents';
import {
  buildStepLimitReport,
  readSubagentWork,
  readSubagentStepLimit,
  createSubagentStepLimitRecovery,
} from './subagentStepLimit';
import { createToolExecuteHandler } from '~/agents/handlers';
import { createRun } from '~/agents/run';

function text(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

const CHILD_TASK = 'Research task: price the two cars.';
const FINDING = 'The electric car costs 0.04 EUR per km.';
const COPY_TASK = 'Copy task: read the tariff page.';
const COPY_REPORT = 'Tariff page: 0.2082 EUR per kWh.';
const ANSWER_PATH = '/mnt/data/reponse.md';

function toolCall(id: string, name: string, args: Record<string, unknown>): ChatGenerationChunk {
  return new ChatGenerationChunk({
    text: '',
    message: new AIMessageChunk({
      content: '',
      tool_call_chunks: [{ id, name, args: JSON.stringify(args), index: 0 }],
    }),
  });
}

/**
 * One scripted model for the whole tree. The researcher never stops: each turn it writes a draft
 * and a file, so only its step limit ends it. Its first turn also hands a page to a copy of
 * itself, whose report must reach the orchestrator with the rest. The orchestrator delegates once,
 * then reports what came back.
 */
class Researching extends FakeChatModel {
  private round = 0;

  constructor() {
    super({ responses: ['unused'] });
  }

  async *_streamResponseChunks(messages: BaseMessage[]): AsyncGenerator<ChatGenerationChunk> {
    const transcript = messages.map(text).join('\n');
    if (transcript.includes(COPY_TASK)) {
      yield this._createResponseChunk(COPY_REPORT);
      return;
    }
    if (transcript.includes(CHILD_TASK)) {
      this.round += 1;
      yield this._createResponseChunk(`Draft ${this.round}: ${FINDING}`);
      yield this.round === 1
        ? toolCall(`copy_${this.round}`, Constants.SUBAGENT, {
            subagent_type: 'self',
            description: COPY_TASK,
          })
        : toolCall(`write_${this.round}`, 'create_file', {
            path: ANSWER_PATH,
            content: `Answer file, version ${this.round}: ${FINDING}`,
          });
      return;
    }
    const outcome = messages.filter((message) => message.getType() === 'tool').pop();
    if (outcome != null) {
      yield this._createResponseChunk(`Reported: ${text(outcome)}`);
      return;
    }
    yield toolCall('call_research', Constants.SUBAGENT, {
      subagent_type: 'researcher',
      description: CHILD_TASK,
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
    recursion_limit: 9,
    model_parameters: { model: 'gpt-4o', apiKey: 'test' },
    ...extra,
  };
}

async function delegateToALoopingResearcher() {
  /** A real create_file, run through the tool event as LibreChat runs its tools. */
  const written: string[] = [];
  const createFile = tool(
    async ({ path, content }) => {
      written.push(content);
      return `Created ${path}.`;
    },
    {
      name: 'create_file',
      description: 'Write a file.',
      schema: z.object({ path: z.string(), content: z.string() }),
    },
  );
  const researcher = makeAgent('researcher', {
    subagents: { enabled: true, agent_ids: [] },
    toolDefinitions: [
      {
        name: 'create_file',
        description: 'Write a file.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
        },
      },
    ],
  });
  const orchestrator = makeAgent('orchestrator', {
    recursion_limit: 50,
    subagents: { enabled: true, agent_ids: ['researcher'] },
    subagentAgentConfigs: [researcher],
  });
  const handlers: Record<string, EventHandler> = {
    [GraphEvents.ON_SUBAGENT_UPDATE]: { handle: () => undefined },
    [GraphEvents.ON_TOOL_EXECUTE]: createToolExecuteHandler({
      loadTools: async () => ({ loadedTools: [createFile] }),
    }),
  };
  const messages = [new HumanMessage('Compare the two cars.')];
  const run = await createRun({
    agents: [orchestrator] as never,
    messages,
    runId: 'subagent-step-limit',
    signal: new AbortController().signal,
    customHandlers: handlers,
    streaming: true,
    streamUsage: true,
  });
  if (!run.Graph) {
    throw new Error('Missing graph');
  }
  const model = new Researching();
  run.Graph.overrideModel = model;
  run.Graph.setSubagentModelOverride(model);
  await run.processStream(
    { messages },
    { configurable: { thread_id: 'subagent-step-limit' }, recursionLimit: 50, version: 'v2' },
  );
  const toolResults = (run.getRunMessages() ?? [])
    .filter((message) => message.getType() === 'tool')
    .map(text);
  return { delivered: toolResults.join('\n'), written };
}

describe('a subagent cut by its step limit', () => {
  it('hands the parent its last text, its files, its copies’ reports and the cut', async () => {
    const { delivered, written } = await delegateToALoopingResearcher();

    expect(written.length).toBeGreaterThan(0);
    expect(delivered).toContain('used all 9 of its steps');
    expect(delivered).toMatch(/Draft \d+: The electric car costs 0\.04 EUR per km\./);
    expect(delivered).toContain(`Files it wrote:\n- ${ANSWER_PATH}`);
    expect(delivered).toContain(COPY_REPORT);
    expect(delivered).not.toMatch(/recursion|langchain/i);
  }, 60_000);

  it('hands the parent the content of the file it wrote last, the parent cannot read it', async () => {
    const { delivered, written } = await delegateToALoopingResearcher();
    const versions = [...delivered.matchAll(/Answer file, version (\d+):/g)].map((match) =>
      Number(match[1]),
    );

    expect(versions).toHaveLength(1);
    expect(versions[0]).toBeGreaterThan(2);
    const content = `Answer file, version ${versions[0]}: ${FINDING}`;
    expect(delivered).toContain(content);
    /** Said written only when the tool really wrote it. */
    expect(delivered.includes('may never have been written')).toBe(!written.includes(content));
  }, 60_000);
});

describe('readSubagentStepLimit', () => {
  it('reads the limit the SDK wrote in a subagent failure', () => {
    expect(
      readSubagentStepLimit(
        'Subagent error: Recursion limit of 99 reached without hitting a stop condition. You can increase the limit by setting the "recursionLimit" config key.',
      ),
    ).toBe(99);
  });

  it('leaves any other subagent result alone', () => {
    expect(
      readSubagentStepLimit('Subagent error: Unable to initialize the selected subagent.'),
    ).toBe(null);
    expect(readSubagentStepLimit('Recursion limit of 99 reached, says the answer.')).toBe(null);
    expect(readSubagentStepLimit({ content: 'Subagent error: Recursion limit of 9 reached' })).toBe(
      null,
    );
  });
});

describe('buildStepLimitReport', () => {
  it('puts the cut first and the longest part, the reports, last', () => {
    const report = buildStepLimitReport({
      steps: 99,
      lastText: 'Final draft.',
      files: ['/mnt/data/reponse.md'],
      attemptedFiles: ['calculs.py'],
      answerFile: { path: '/mnt/data/reponse.md', content: 'The full answer.', confirmed: true },
      unreadableFileCalls: 0,
      copyReports: ['Copy one found the tariff.'],
    });

    expect(report.indexOf('99 of its steps')).toBeLessThan(report.indexOf('/mnt/data/reponse.md'));
    expect(report.indexOf('calculs.py')).toBeLessThan(report.indexOf('Final draft.'));
    expect(report.indexOf('Final draft.')).toBeLessThan(report.indexOf('The full answer.'));
    expect(report.indexOf('The full answer.')).toBeLessThan(report.indexOf('Copy one found'));
    expect(report).toContain('not a crash');
    expect(report).toContain('do not relaunch the same task unchanged');
  });

  it('says plainly when the subagent wrote no text and no file', () => {
    const report = buildStepLimitReport({
      steps: 9,
      lastText: null,
      files: [],
      attemptedFiles: [],
      answerFile: null,
      unreadableFileCalls: 0,
      copyReports: [],
    });

    expect(report).toContain('It wrote no text before the cut.');
    expect(report).toContain('No file written by it was seen.');
  });
});

function fileCall(args: unknown, output?: string) {
  return { type: 'tool_call', tool_call: { id: 'write', name: 'create_file', args, output } };
}

describe('readSubagentWork', () => {
  const args = JSON.stringify({ path: ANSWER_PATH, content: 'The answer.' });

  it('says written only for a file whose call came back without an error', () => {
    const work = readSubagentWork([fileCall(args, `Created ${ANSWER_PATH}.`)], 9);

    expect(work.files).toEqual([ANSWER_PATH]);
    expect(work.attemptedFiles).toEqual([]);
    expect(work.answerFile).toEqual({ path: ANSWER_PATH, content: 'The answer.', confirmed: true });
  });

  it('keeps a failed call and a call cut before it ran apart, as files it tried to write', () => {
    const failed = readSubagentWork(
      [fileCall(args, 'Error: Tool "create_file" not found.\n Please fix your mistakes.')],
      9,
    );
    const cut = readSubagentWork([fileCall(args)], 9);

    for (const work of [failed, cut]) {
      expect(work.files).toEqual([]);
      expect(work.attemptedFiles).toEqual([ANSWER_PATH]);
      expect(work.answerFile?.confirmed).toBe(false);
      expect(buildStepLimitReport(work)).toContain('may never have been written');
    }
  });

  it('reads the content of an attached create_file, which names it text', () => {
    const work = readSubagentWork(
      [
        fileCall(
          JSON.stringify({ path: ANSWER_PATH, text: 'The answer.' }),
          `Created ${ANSWER_PATH}.`,
        ),
      ],
      9,
    );
    expect(work.answerFile).toEqual({ path: ANSWER_PATH, content: 'The answer.', confirmed: true });
  });

  it('does not list a file it also wrote among the files it only tried to write', () => {
    const work = readSubagentWork([fileCall(args, 'Created.'), fileCall(args)], 9);

    expect(work.files).toEqual([ANSWER_PATH]);
    expect(work.attemptedFiles).toEqual([]);
  });

  it('says so when a call reached it with arguments cut short', () => {
    const work = readSubagentWork([fileCall('{"path":"/mnt/data/rep', 'Created.')], 9);

    expect(work.unreadableFileCalls).toBe(1);
    expect(buildStepLimitReport(work)).toContain(
      '1 file-writing call could not be read: its arguments reached the parent incomplete.',
    );
  });
});

describe('createSubagentStepLimitRecovery', () => {
  it('replaces nothing for a tool other than subagent, or a subagent that finished', async () => {
    const recovery = createSubagentStepLimitRecovery();
    const base = { hook_event_name: 'PostToolUse' as const, runId: 'run', toolInput: {} };

    const other = await recovery.hook(
      {
        ...base,
        toolName: 'create_file',
        toolUseId: 'call_1',
        toolOutput: 'Subagent error: Recursion limit of 9 reached',
      },
      new AbortController().signal,
    );
    const finished = await recovery.hook(
      { ...base, toolName: Constants.SUBAGENT, toolUseId: 'call_2', toolOutput: 'Done.' },
      new AbortController().signal,
    );

    expect(other).toEqual({});
    expect(finished).toEqual({});
  });
});
