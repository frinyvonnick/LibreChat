/** @jest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { render, screen } from '@testing-library/react';
import { formatGoalRelaunchInput } from 'librechat-data-provider';
import type { TMessage } from 'librechat-data-provider';
import { DisplayMessage } from '../../components/messages/MessageBody';
import { createMessagePartsHost } from '../../__fixtures__/partsHost';
import { createMessagesHost } from '../../__fixtures__/messagesHost';
import { MessagesHostProvider } from '../../react/messages/host';
import { MessagePartsHostProvider } from '../../react/host';
import { isGoalRelaunchText } from '../GoalRelaunchText';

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

const relaunch = formatGoalRelaunchInput({
  relaunch: 3,
  maxRelaunches: 50,
  reason: 'two tests still fail',
  condition: 'all tests pass',
  maxTurnsWithoutTool: 3,
});

function drawUserText(text: string) {
  return render(
    <MessagesHostProvider host={createMessagesHost({})}>
      <MessagePartsHostProvider
        host={createMessagePartsHost({
          useUserTextPreferences: () => ({
            enableUserMsgMarkdown: false,
            collapseLongUserMessages: false,
            usernameDisplay: false,
          }),
        })}
      >
        <DisplayMessage
          text={text}
          isCreatedByUser
          message={{ messageId: 'm1', isCreatedByUser: true } as TMessage}
        />
      </MessagePartsHostProvider>
    </MessagesHostProvider>,
  );
}

describe('a /goal relaunch in the transcript', () => {
  it('shows a relaunch message in the person’s language, without the instruction to the agent', () => {
    drawUserText(relaunch);

    expect(
      screen.getByText('↻ Objectif — relance 3/50 : two tests still fail'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Continue vers l’objectif/)).not.toBeInTheDocument();
  });

  it('tells a relaunch from an ordinary message', () => {
    expect(isGoalRelaunchText(relaunch)).toBe(true);
    expect(isGoalRelaunchText('/goal all tests pass')).toBe(false);
    expect(isGoalRelaunchText('↻ Goal is a nice word')).toBe(false);

    drawUserText('/goal all tests pass');
    expect(screen.getByText('/goal all tests pass')).toBeInTheDocument();
  });
});
