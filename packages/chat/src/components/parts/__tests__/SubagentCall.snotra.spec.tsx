/**
 * @jest-environment jsdom
 */
import React, { useState } from 'react';
import { render } from '@testing-library/react';
import { ContentTypes } from 'librechat-data-provider';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { subagentProgressKey, subagentProgressByToolCallId } from '../../../react/subagents/state';
import { initSubagentAggregatorState, initSubagentTickerState } from '../../../core';
import { createSubagentsHost } from '../../../__fixtures__/subagentsHost';
import { createMessagePartsHost } from '../../../__fixtures__/partsHost';
import { createMessagesHost } from '../../../__fixtures__/messagesHost';
import { SubagentsHostProvider } from '../../../react/subagents/host';
import { MessagesHostProvider } from '../../../react/messages/host';
import { MessagePartsHostProvider } from '../../../react/host';
import { initEnglish } from '../../../__fixtures__/i18n';
import { MessageContext } from '../../../react/message';
import SubagentCall from '../SubagentCall';

beforeAll(initEnglish);

const message = {
  messageId: 'parent-message',
  conversationId: 'parent-conversation',
  partIndex: 6,
};

/** The message ids the card's preview draws its child's newest part under: a copy the child
 *  started, drawn there, keys its progress from it. */
function renderSpecialistCard(): string[] {
  const drawnUnder: string[] = [];
  const partsHost = createMessagePartsHost({
    renderContentParts: ({ messageId }) => {
      drawnUnder.push(messageId);
      return null;
    },
  });
  function Root({ children }: { children: React.ReactNode }) {
    const [store] = useState(() => {
      const created = createStore();
      created.set(
        subagentProgressByToolCallId(
          subagentProgressKey(message.messageId, 'call-specialist', message.partIndex),
        ),
        {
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
        },
      );
      return created;
    });
    const [queryClient] = useState(() => new QueryClient());
    return (
      <QueryClientProvider client={queryClient}>
        <JotaiProvider store={store}>
          <MessagePartsHostProvider host={partsHost}>
            <MessagesHostProvider host={createMessagesHost()}>
              <SubagentsHostProvider host={createSubagentsHost()}>
                <MessageContext.Provider value={{ ...message, isExpanded: false }}>
                  {children}
                </MessageContext.Provider>
              </SubagentsHostProvider>
            </MessagesHostProvider>
          </MessagePartsHostProvider>
        </JotaiProvider>
      </QueryClientProvider>
    );
  }
  render(
    <Root>
      <SubagentCall
        toolCallId="call-specialist"
        initialProgress={0.3}
        isSubmitting
        args={{ subagent_type: 'researcher', description: 'search' }}
      />
    </Root>,
  );
  return drawnUnder;
}

describe('the card of a running subagent (Snotra)', () => {
  it('draws its preview under the child key, so a copy the child started shows its step there', () => {
    const drawnUnder = renderSpecialistCard();

    expect(drawnUnder.length).toBeGreaterThan(0);
    expect(new Set(drawnUnder)).toEqual(
      new Set([subagentProgressKey(message.messageId, 'call-specialist', message.partIndex)]),
    );
  });
});
