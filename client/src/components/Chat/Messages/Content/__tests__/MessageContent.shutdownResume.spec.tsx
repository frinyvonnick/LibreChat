import { render, screen } from '@testing-library/react';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { TMessage } from 'librechat-data-provider';
import { DisplayMessage } from '../MessageContent';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useOnline: () => true,
}));
jest.mock('~/hooks/Messages/useSmoothStreaming', () => () => false);
jest.mock('~/Providers/MessagePartsHostContext', () => ({
  useMessagePartsHost: () => ({
    useMessage: () => ({ isSubmitting: false, isLatestMessage: true }),
    useUserTextPreferences: () => ({
      enableUserMsgMarkdown: false,
      collapseLongUserMessages: false,
    }),
  }),
}));
jest.mock('@librechat/chat/components', () => ({
  Thinking: () => null,
  EmptyText: () => null,
  ToolCallLimitNotice: () => null,
  CollapsibleText: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Container: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const message = { messageId: 'user-2', isCreatedByUser: true } as TMessage;

describe('a user message in the thread (fork snotra)', () => {
  it('shows the shutdown resume message greyed out and translated', () => {
    render(<DisplayMessage text={SHUTDOWN_RESUME_INPUT} isCreatedByUser message={message} />);

    expect(screen.getByText('com_ui_shutdown_resume')).toHaveClass('text-text-secondary');
    expect(screen.queryByText(SHUTDOWN_RESUME_INPUT)).not.toBeInTheDocument();
  });

  it('shows any other text as it is', () => {
    const text = `${SHUTDOWN_RESUME_INPUT} Merci.`;
    render(<DisplayMessage text={text} isCreatedByUser message={message} />);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText('com_ui_shutdown_resume')).not.toBeInTheDocument();
  });
});
