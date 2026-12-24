import { Constants, StepEvents, ContentTypes } from 'librechat-data-provider';
import type { TMessage, EventSubmission, SubagentUpdateEvent } from 'librechat-data-provider';
import type { StepContext } from '../../core/reducer';
import {
  reduceStep,
  syncStreamMessage,
  createStreamState,
  subagentProgressKey,
} from '../../core/reducer';

const user: TMessage = {
  messageId: 'user-1',
  conversationId: 'conv-1',
  parentMessageId: Constants.NO_PARENT as string,
  isCreatedByUser: true,
  text: 'Hello',
  sender: 'User',
};

const context = (): StepContext => {
  let messages: TMessage[] = [user];
  const submission = {
    userMessage: user,
    isRegenerate: false,
    messages: [],
    conversation: { conversationId: 'conv-1' },
    initialResponse: { ...user, messageId: 'resp-1', isCreatedByUser: false, content: [] },
  } as unknown as EventSubmission;
  return {
    submission,
    getMessages: () => messages,
    setMessages: (next) => {
      messages = next;
    },
  };
};

const response: TMessage = {
  ...user,
  messageId: 'resp-1',
  isCreatedByUser: false,
  content: [
    { type: ContentTypes.TEXT, text: 'x' },
    {
      type: ContentTypes.TOOL_CALL,
      tool_call: { id: 'call-child', name: Constants.SUBAGENT, args: '{}', type: 'tool_call' },
    },
  ] as TMessage['content'],
};

const childEntry = {
  subagentRunId: 'child-run',
  subagentType: 'web',
  subagentKind: 'agent' as const,
  subagentAgentId: 'web',
  parentRunId: 'resp-1',
  parentToolCallId: 'call-child',
};

/** What the SDK sends for the child: its own entry closes its ancestry. */
const childUpdate: SubagentUpdateEvent = {
  runId: 'resp-1',
  subagentRunId: 'child-run',
  subagentType: 'web',
  subagentAgentId: 'web',
  parentToolCallId: 'call-child',
  depth: 1,
  ancestry: [childEntry],
  phase: 'start',
  timestamp: '2026-12-24T13:59:10.000Z',
};

/** A copy the child started: its parent call lives in the child's content, never in the message. */
const grandchildUpdate = (grandchild: number): SubagentUpdateEvent => ({
  runId: 'resp-1',
  parentRunId: 'child-graph-run',
  subagentRunId: `grandchild-run-${grandchild}`,
  subagentType: 'self',
  subagentAgentId: 'web',
  parentToolCallId: `call-grandchild-${grandchild}`,
  depth: 2,
  ancestry: [
    childEntry,
    {
      subagentRunId: `grandchild-run-${grandchild}`,
      subagentType: 'self',
      subagentKind: 'agent',
      subagentAgentId: 'web',
      parentRunId: 'child-graph-run',
      parentToolCallId: `call-grandchild-${grandchild}`,
    },
  ],
  phase: 'message_delta',
  data: { delta: { content: [{ type: 'text', text: 'Volet' }] } },
  timestamp: '2026-12-24T13:59:32.000Z',
});

const childKey = subagentProgressKey('resp-1', 'call-child', 1);

describe('subagents started by a subagent (Snotra)', () => {
  it('routes a copy started by the child to its card in the child panel', () => {
    const state = createStreamState();
    const ctx = context();
    syncStreamMessage(state, response);
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: childUpdate }, ctx);

    const effects = reduceStep(
      state,
      { event: StepEvents.ON_SUBAGENT_UPDATE, data: grandchildUpdate(1) },
      ctx,
    ).filter((effect) => effect.type === 'subagent');

    expect(effects).toEqual([
      {
        type: 'subagent',
        invocationKey: subagentProgressKey(childKey, 'call-grandchild-1', 0),
        events: [grandchildUpdate(1)],
      },
    ]);
    expect(state.pendingSubagents.size).toBe(0);
  });

  it('releases a copy buffered before the message sync, after its parent child', () => {
    const state = createStreamState();
    const ctx = context();
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: childUpdate }, ctx);
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: grandchildUpdate(2) }, ctx);

    const effects = syncStreamMessage(state, response);

    expect(effects).toEqual([
      { type: 'subagent', invocationKey: childKey, events: [childUpdate] },
      {
        type: 'subagent',
        invocationKey: subagentProgressKey(childKey, 'call-grandchild-2', 0),
        events: [grandchildUpdate(2)],
      },
    ]);
  });

  it('never claims a call of the message for a copy whose parent child is unknown', () => {
    const state = createStreamState();
    const ctx = context();
    syncStreamMessage(state, response);
    const orphan = { ...grandchildUpdate(3), parentToolCallId: undefined };

    const effects = reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: orphan }, ctx);

    expect(effects.filter((effect) => effect.type === 'subagent')).toEqual([]);
    expect(state.claimedInvocations.has(childKey)).toBe(false);
  });

  it('keys a card in a child panel by its call, whatever its place in the child content', () => {
    expect(subagentProgressKey(childKey, 'call-grandchild-1', 7)).toBe(
      subagentProgressKey(childKey, 'call-grandchild-1', 0),
    );
    expect(subagentProgressKey('resp-1', 'call-child', 1)).not.toBe(
      subagentProgressKey('resp-1', 'call-child', 2),
    );
  });

  it('routes a subagent three levels down to its card in the copy panel', () => {
    const state = createStreamState();
    const ctx = context();
    syncStreamMessage(state, response);
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: childUpdate }, ctx);
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: grandchildUpdate(1) }, ctx);
    const parent = grandchildUpdate(1).ancestry ?? [];
    const greatGrandchild: SubagentUpdateEvent = {
      ...grandchildUpdate(1),
      subagentRunId: 'great-grandchild-run',
      parentToolCallId: 'call-great-grandchild',
      depth: 3,
      ancestry: [
        ...parent,
        {
          subagentRunId: 'great-grandchild-run',
          subagentType: 'self',
          subagentKind: 'agent',
          subagentAgentId: 'web',
          parentRunId: 'grandchild-graph-run',
          parentToolCallId: 'call-great-grandchild',
        },
      ],
    };

    const effects = reduceStep(
      state,
      { event: StepEvents.ON_SUBAGENT_UPDATE, data: greatGrandchild },
      ctx,
    ).filter((effect) => effect.type === 'subagent');

    const grandchildKey = subagentProgressKey(childKey, 'call-grandchild-1', 0);
    expect(effects).toEqual([
      {
        type: 'subagent',
        invocationKey: subagentProgressKey(grandchildKey, 'call-great-grandchild', 0),
        events: [greatGrandchild],
      },
    ]);
  });

  it('releases a waiting copy as soon as its parent child is claimed by its own update', () => {
    const state = createStreamState();
    const ctx = context();
    syncStreamMessage(state, response);
    reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: grandchildUpdate(4) }, ctx);
    expect(state.pendingSubagents.has('grandchild-run-4')).toBe(true);

    const released = reduceStep(
      state,
      { event: StepEvents.ON_SUBAGENT_UPDATE, data: childUpdate },
      ctx,
    ).filter((effect) => effect.type === 'subagent');

    const grandchildKey = subagentProgressKey(childKey, 'call-grandchild-4', 0);
    expect(released).toEqual([
      { type: 'subagent', invocationKey: childKey, events: [childUpdate] },
      { type: 'subagent', invocationKey: grandchildKey, events: [grandchildUpdate(4)] },
    ]);
    expect(state.pendingSubagents.size).toBe(0);

    const next = { ...grandchildUpdate(4), phase: 'stop' as const, data: undefined };
    const after = reduceStep(state, { event: StepEvents.ON_SUBAGENT_UPDATE, data: next }, ctx);
    expect(after.filter((effect) => effect.type === 'subagent')).toEqual([
      { type: 'subagent', invocationKey: grandchildKey, events: [next] },
    ]);
  });
});
