/**
 * @jest-environment jsdom
 */
import React, { useState } from 'react';
import { render } from '@testing-library/react';
import { ContentTypes } from 'librechat-data-provider';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ActiveSubagentPanel } from '../../../react/subagents/state';
import type { ChatSurface } from '../../../react/subagents/surface';
import { subagentProgressKey, subagentProgressByToolCallId } from '../../../react/subagents/state';
import { initSubagentAggregatorState, initSubagentTickerState } from '../../../core';
import { SubagentPanelStateContext } from '../../../react/subagents/surface';
import { createSubagentsHost } from '../../../__fixtures__/subagentsHost';
import { createMessagePartsHost } from '../../../__fixtures__/partsHost';
import { createMessagesHost } from '../../../__fixtures__/messagesHost';
import { ChatSurfaceProvider } from '../../../react/subagents/provider';
import { SubagentsHostProvider } from '../../../react/subagents/host';
import { subagentPanelState } from '../../../react/subagents/runtime';
import { MessagesHostProvider } from '../../../react/messages/host';
import { MessagePartsHostProvider } from '../../../react/host';
import { initEnglish } from '../../../__fixtures__/i18n';
import SubagentThreadPanel from '../panel';

beforeAll(initEnglish);

/** A specialist still running, opened from its card in the thread. */
const selection: ActiveSubagentPanel = {
  host: 'conversation',
  parentConversationId: 'parent-conversation',
  parentMessageId: 'parent-message',
  toolCallId: 'call-specialist',
  partIndex: 6,
  subagentType: 'researcher',
  initialProgress: 0,
  isSubmitting: true,
};

const surface: ChatSurface = {
  enterToSend: true,
  maximizeChatSpace: false,
  showScrollButton: true,
  composerBindings: {
    shortcutsEnabled: true,
    submitOverride: undefined,
    yieldedChords: new Set<string>(),
  },
  claimForeground: () => undefined,
  handOffComposerText: () => undefined,
};

/** The message ids the panel draws the specialist's content under: the cards in that content,
 *  among them the copies it started, key their progress from it. */
function renderPanel(): string[] {
  const drawnUnder: string[] = [];
  const partsHost = createMessagePartsHost({
    renderContentParts: ({ messageId }) => {
      drawnUnder.push(messageId);
      return null;
    },
  });
  const specialistKey = subagentProgressKey(
    selection.parentMessageId,
    selection.toolCallId,
    selection.partIndex,
  );
  function Root({ children }: { children: React.ReactNode }) {
    const [store] = useState(() => {
      const created = createStore();
      created.set(subagentProgressByToolCallId(specialistKey), {
        subagentRunId: 'specialist-run',
        subagentType: 'researcher',
        status: 'tool_calls_dispatched',
        contentParts: [
          {
            type: ContentTypes.TOOL_CALL,
            tool_call: {
              id: 'call-copy',
              name: 'subagent',
              args: '{}',
              type: 'tool_call',
              progress: 0.1,
            },
          },
        ],
        aggregatorState: initSubagentAggregatorState(),
        tickerState: initSubagentTickerState(),
        coverage: 'suffix',
      });
      return created;
    });
    const [queryClient] = useState(() => new QueryClient());
    return (
      <QueryClientProvider client={queryClient}>
        <JotaiProvider store={store}>
          <MessagePartsHostProvider host={partsHost}>
            <MessagesHostProvider host={createMessagesHost()}>
              <SubagentsHostProvider host={createSubagentsHost()}>
                <ChatSurfaceProvider value={surface}>
                  <SubagentPanelStateContext.Provider
                    value={{ ...subagentPanelState, useActivityStream: () => ({ isReady: false }) }}
                  >
                    {children}
                  </SubagentPanelStateContext.Provider>
                </ChatSurfaceProvider>
              </SubagentsHostProvider>
            </MessagesHostProvider>
          </MessagePartsHostProvider>
        </JotaiProvider>
      </QueryClientProvider>
    );
  }
  render(
    <Root>
      <SubagentThreadPanel selection={selection} />
    </Root>,
  );
  return drawnUnder;
}

describe('the panel of a running subagent (Snotra)', () => {
  it('draws the child content under its invocation key, where the copies it starts are routed', () => {
    const drawnUnder = renderPanel();

    expect(drawnUnder.length).toBeGreaterThan(0);
    expect(new Set(drawnUnder)).toEqual(
      new Set([
        subagentProgressKey(selection.parentMessageId, selection.toolCallId, selection.partIndex),
      ]),
    );
  });
});
