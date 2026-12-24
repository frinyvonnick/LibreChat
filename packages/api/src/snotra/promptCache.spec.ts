import { splitAtRecencyBoundary } from '@librechat/agents';
import { HumanMessage, AIMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { TurnContextAgent } from './promptCache';
import {
  holdRunContext,
  usesPrefixCache,
  placeTurnContext,
  placeAlwaysApplySkillPrimes,
  TURN_CONTEXT_KEY,
  withPlacedTurnContext,
  releasePausedTurnContext,
} from './promptCache';

const STABLE = { endpoints: { agents: { promptCache: { stableContext: true } } } };
const tokenCounter = () => 1;

function custom(extra: Partial<TurnContextAgent> = {}): TurnContextAgent {
  return { provider: 'openAI', endpoint: 'Qwen4-35B-A3B', ...extra };
}

function human(content: string, sourceMessageId: string): HumanMessage {
  return new HumanMessage({ content, additional_kwargs: { sourceMessageId } });
}

const text = (message: BaseMessage) => String(message.content);

describe('usesPrefixCache', () => {
  it('is on for one agent on a custom endpoint with stableContext', () => {
    expect(
      usesPrefixCache({ agent: custom(), config: STABLE, agentCount: 1, eventActorTurn: false }),
    ).toBe(true);
  });

  it.each([
    ['stableContext off', custom(), {}, 1, false],
    ['the native OpenAI endpoint', custom({ endpoint: 'openAI' }), STABLE, 1, false],
    ['another provider', custom({ provider: 'anthropic' }), STABLE, 1, false],
    ['several agents', custom(), STABLE, 2, false],
    ['an event-actor turn', custom(), STABLE, 1, true],
  ])('is off for %s', (_name, agent, config, agentCount, eventActorTurn) => {
    expect(usesPrefixCache({ agent, config, agentCount, eventActorTurn })).toBe(false);
  });
});

describe('placeTurnContext', () => {
  it('moves the run context, the per-turn tool context and the retained answers before the latest user message', async () => {
    const agent = custom({
      dynamicToolContextMap: { queued_files: 'Queued: report.pdf', web_search: 'Date: today' },
    });
    expect(holdRunContext(agent, { changing: 'Memories: Nantes', fixed: 'Handbook' }, true)).toBe(
      'Handbook',
    );

    const result = await placeTurnContext({
      agent,
      prefixCache: true,
      messages: [human('first', 'u1'), new AIMessage('answer'), human('latest', 'u2')],
      indexTokenCountMap: { 0: 5, 1: 6, 2: 7 },
      tokenCounter,
      history: [],
      retainedAnswers: 'Q: env?\nA: staging',
    });

    expect(result.messages.map(text)).toEqual([
      'first',
      'answer',
      `${result.dynamicContext}\n\nlatest`,
    ]);
    expect(result.messages[2].additional_kwargs).toEqual({
      sourceMessageId: 'u2',
      [TURN_CONTEXT_KEY]: result.dynamicContext,
    });
    expect(result.dynamicContext).toContain('Memories: Nantes\n\nQueued: report.pdf\n\nQ: env?');
    expect(result.indexTokenCountMap).toEqual({ 0: 5, 1: 6, 2: 1 });
    /** The conversation-dated entry stays for `createRun`'s conversation instructions. */
    expect(agent.dynamicToolContextMap).toEqual({ web_search: 'Date: today' });
    expect(agent.placedTurnContext).toBe('Memories: Nantes\n\nQueued: report.pdf');
  });

  it('puts each stored context back before its own user message, and leaves out a summarized one', async () => {
    const result = await placeTurnContext({
      agent: custom(),
      prefixCache: true,
      messages: [human('first', 'u1'), new AIMessage('answer'), human('latest', 'u2')],
      tokenCounter,
      history: [
        { parentMessageId: 'u0', isCreatedByUser: false, metadata: { dynamicContext: 'gone' } },
        { parentMessageId: 'u1', isCreatedByUser: false, metadata: { dynamicContext: 'kept' } },
      ],
    });

    expect(result.messages.map(text)).toEqual(['kept\n\nfirst', 'answer', 'latest']);
    expect(result.dynamicContext).toBeUndefined();
  });

  it('keeps the stored context of a continued response instead of adding a second one', async () => {
    const result = await placeTurnContext({
      agent: custom(),
      prefixCache: true,
      messages: [human('latest', 'u2'), new AIMessage('partial')],
      tokenCounter,
      history: [
        { parentMessageId: 'u2', isCreatedByUser: false, metadata: { dynamicContext: 'stored' } },
      ],
    });

    expect(result.messages.map(text)).toEqual(['stored\n\nlatest', 'partial']);
    expect(result.dynamicContext).toBe('stored');
  });

  it('leaves the messages to upstream when the turn does not use the prefix cache', async () => {
    const messages = [human('latest', 'u2')];
    const result = await placeTurnContext({
      agent: custom(),
      prefixCache: false,
      messages,
      tokenCounter,
      history: [{ parentMessageId: 'u2', metadata: { dynamicContext: 'stored' } }],
    });

    expect(result.messages).toEqual(messages);
    expect(result.dynamicContext).toBeUndefined();
  });

  it('gives the context back to the system message when no user message is left', async () => {
    const agent = custom({ additional_instructions: 'Fixed.' });
    holdRunContext(agent, { changing: 'Memories', fixed: '' }, true);

    const result = await placeTurnContext({
      agent,
      prefixCache: true,
      messages: [new AIMessage('summary only')],
      tokenCounter,
      history: [],
    });

    expect(result.messages.map(text)).toEqual(['summary only']);
    expect(agent.additional_instructions).toBe('Fixed.\n\nMemories');
    expect(agent.placedTurnContext).toBeUndefined();
  });
});

describe('the recent turns the SDK keeps when it summarizes', () => {
  it('counts each turn once and keeps every context with its question', async () => {
    const agent = custom();
    holdRunContext(agent, { changing: 'Memories: third', fixed: '' }, true);
    const result = await placeTurnContext({
      agent,
      prefixCache: true,
      messages: [
        human('first', 'u1'),
        new AIMessage('answer one'),
        human('second', 'u2'),
        new AIMessage('answer two'),
        human('third', 'u3'),
      ],
      tokenCounter,
      history: [
        { parentMessageId: 'u1', isCreatedByUser: false, metadata: { dynamicContext: 'ctx-1' } },
        { parentMessageId: 'u2', isCreatedByUser: false, metadata: { dynamicContext: 'ctx-2' } },
      ],
    });

    const split = splitAtRecencyBoundary(result.messages, { turns: 2 });

    expect(split.tail.map(text)).toEqual([
      expect.stringMatching(/ctx-2[\s\S]*second$/),
      'answer two',
      expect.stringMatching(/Memories: third[\s\S]*third$/),
    ]);
  });
});

describe('a self subagent', () => {
  it('gets the placed context back in its instructions, on its own copy of the inputs', () => {
    const agent = custom({ placedTurnContext: 'Memories' });
    const parent = {
      additional_instructions: 'Fixed.',
      clientOptions: { model: 'm' },
      graphTools: [],
    };

    const child = withPlacedTurnContext(agent, undefined, parent);

    expect(child?.additional_instructions).toBe('Fixed.\n\nMemories');
    expect(child?.clientOptions).not.toBe(parent.clientOptions);
    expect(child).not.toHaveProperty('graphTools');
    expect(parent.graphTools).toEqual([]);
    expect(withPlacedTurnContext(custom(), undefined, parent)).toBeUndefined();
  });

  it('gets the paused context of a resumed turn, run date included', async () => {
    const paused = custom({
      dynamicToolContextMap: { queued_files: 'Queued', web_search: 'Date: today' },
    });
    holdRunContext(paused, { changing: 'Memories', fixed: '' }, true);
    const { dynamicContext } = await placeTurnContext({
      agent: paused,
      prefixCache: true,
      messages: [human('latest', 'u2')],
      tokenCounter,
      history: [],
      clock: {
        turnStartedAt: Date.UTC(2026, 11, 16, 8, 0),
        conversationCreatedAt: new Date(Date.UTC(2026, 11, 15, 8, 0)).toISOString(),
      },
    });
    const resumed = custom({ dynamicToolContextMap: { queued_files: 'Queued' } });

    releasePausedTurnContext(resumed, dynamicContext ?? '');

    expect(resumed.placedTurnContext).toBe(paused.placedTurnContext);
    expect(resumed.placedTurnContext).toContain('Memories\n\nQueued');
    expect(resumed.placedTurnContext).toContain('Current date for this run');
    expect(resumed.dynamicToolContextMap).toEqual({});
  });
});

describe("this turn's skill primes", () => {
  const prime = (name: string, trigger: string) =>
    new HumanMessage({
      content: `skill ${name}`,
      additional_kwargs: { isMeta: true, source: 'skill', trigger, skillName: name },
    });

  it('moves an always-apply prime first, keeps a manual one before the question, and their counts follow', () => {
    const messages = [
      human('first question', 'u1'),
      new AIMessage('first answer'),
      prime('plan', 'always-apply'),
      prime('picked', 'manual'),
      human('latest question', 'u2'),
    ];
    const placed = placeAlwaysApplySkillPrimes({
      prefixCache: true,
      messages,
      indexTokenCountMap: { 0: 10, 1: 11, 2: 12, 3: 13, 4: 14 },
    });

    expect(placed.messages.map(text)).toEqual([
      'skill plan',
      'first question',
      'first answer',
      'skill picked',
      'latest question',
    ]);
    expect(placed.indexTokenCountMap).toEqual({ 0: 12, 1: 10, 2: 11, 3: 13, 4: 14 });
  });

  it('leaves the messages as upstream placed them without the prefix cache', () => {
    const messages = [
      human('first question', 'u1'),
      prime('plan', 'always-apply'),
      human('q', 'u2'),
    ];
    const placed = placeAlwaysApplySkillPrimes({
      prefixCache: false,
      messages,
      indexTokenCountMap: { 0: 1, 1: 2, 2: 3 },
    });

    expect(placed.messages).toBe(messages);
    expect(placed.indexTokenCountMap).toEqual({ 0: 1, 1: 2, 2: 3 });
  });
});
