/** @jest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { render, screen } from '@testing-library/react';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { TMessage } from 'librechat-data-provider';
import { DisplayMessage } from '../../components/messages/MessageBody';
import { createMessagePartsHost } from '../../__fixtures__/partsHost';
import { createMessagesHost } from '../../__fixtures__/messagesHost';
import { MessagesHostProvider } from '../../react/messages/host';
import { isShutdownResumeText } from '../ShutdownResumeText';
import { MessagePartsHostProvider } from '../../react/host';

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

describe('the resume of a reply cut by an update, in the transcript', () => {
  it('shows the resume message greyed out, in the person’s language', () => {
    drawUserText(SHUTDOWN_RESUME_INPUT);

    const shown = screen.getByText(
      '↻ Il y a eu une coupure pour cause de mise à jour. Reprends là où tu en étais.',
    );
    expect(shown).toHaveClass('text-text-secondary');
  });

  it('tells the exact resume message from any other text, shown as it is', () => {
    expect(isShutdownResumeText(SHUTDOWN_RESUME_INPUT)).toBe(true);
    expect(isShutdownResumeText(`${SHUTDOWN_RESUME_INPUT} merci`)).toBe(false);
    expect(isShutdownResumeText('Reprends là où tu en étais.')).toBe(false);

    const text = `${SHUTDOWN_RESUME_INPUT} Merci.`;
    drawUserText(text);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
