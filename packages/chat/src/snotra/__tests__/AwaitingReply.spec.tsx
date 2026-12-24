/** @jest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import i18next from 'i18next';
import { Provider, createStore } from 'jotai';
import { initReactI18next } from 'react-i18next';
import { render, screen } from '@testing-library/react';
import type { Agents } from 'librechat-data-provider';
import MessageFooter from '../../components/messages/MessageFooter';
import { pendingApprovalActionFamily } from '../../react/approval';
import { submissionStartFamily } from '../../react/generation';
import { askSubmitStatusAtom } from '../../react/parts/ask';

/** The fork's own strings, as `client/src/locales/snotra/<locale>.json` gives them to the app. */
function snotraStrings(locale: string): Record<string, string> {
  const file = path.resolve(__dirname, `../../../../../client/src/locales/snotra/${locale}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

beforeAll(async () => {
  await i18next.use(initReactI18next).init({
    lng: 'fr',
    resources: { fr: { translation: snotraStrings('fr') } },
    interpolation: { escapeValue: false },
  });
});

const CONVERSATION_ID = 'conversation-paused';

const askPause: Agents.PendingAction = {
  actionId: 'action-ask',
  streamId: CONVERSATION_ID,
  conversationId: CONVERSATION_ID,
  payload: { type: 'ask_user_question', question: { question: 'Lequel ?' } },
  createdAt: Date.now(),
} as Agents.PendingAction;

/** The latest reply's footer while its turn counts as running, as the paused turn leaves it. */
function renderStreamingFooter(jotaiStore: ReturnType<typeof createStore>) {
  jotaiStore.set(submissionStartFamily(0), Date.now() - 920_000);
  render(
    <Provider store={jotaiStore}>
      <MessageFooter
        index={0}
        conversationId={CONVERSATION_ID}
        isSubmitting={true}
        isLatestMessage={true}
        isUserSide={false}
        siblingIdx={0}
        siblingCount={1}
        toolbar={<span />}
      />
    </Provider>,
  );
}

describe('a turn paused on the person (snotra)', () => {
  it('says it waits for their reply instead of counting elapsed time', () => {
    const jotaiStore = createStore();
    jotaiStore.set(pendingApprovalActionFamily(CONVERSATION_ID), askPause);
    renderStreamingFooter(jotaiStore);

    expect(screen.getByText('En attente de ta réponse')).toBeInTheDocument();
    expect(screen.queryByTestId('stream-elapsed')).not.toBeInTheDocument();
  });

  it('says the same while a card waits for their decision', () => {
    const jotaiStore = createStore();
    jotaiStore.set(pendingApprovalActionFamily(CONVERSATION_ID), {
      ...askPause,
      actionId: 'action-card',
      payload: {
        type: 'tool_approval',
        action_requests: [{ name: 'create_file', tool_call_id: 'call-1', arguments: {} }],
      },
    } as Agents.PendingAction);
    renderStreamingFooter(jotaiStore);

    expect(screen.getByText('En attente de ta réponse')).toBeInTheDocument();
    expect(screen.queryByTestId('stream-elapsed')).not.toBeInTheDocument();
  });

  it('counts elapsed time again once the answer is sent and the turn resumes', () => {
    const jotaiStore = createStore();
    jotaiStore.set(pendingApprovalActionFamily(CONVERSATION_ID), askPause);
    jotaiStore.set(askSubmitStatusAtom, { [askPause.actionId]: 'submitted' });
    renderStreamingFooter(jotaiStore);

    expect(screen.getByTestId('stream-elapsed')).toBeInTheDocument();
    expect(screen.queryByText('En attente de ta réponse')).not.toBeInTheDocument();
  });

  it('keeps counting elapsed time while nothing waits on the person', () => {
    const jotaiStore = createStore();
    renderStreamingFooter(jotaiStore);

    expect(screen.getByTestId('stream-elapsed')).toBeInTheDocument();
  });
});
