/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import type { ToolCallChrome } from '../../../react/host';
import { createMessagePartsHost } from '../../../__fixtures__/partsHost';
import { translate } from '../../../__fixtures__/toolCallLocale';
import { MessagePartsHostProvider } from '../../../react/host';
import ToolCall from '../ToolCall';

jest.mock('@librechat/client', () => {
  const { translate: localize } = jest.requireActual(
    '../../../__fixtures__/toolCallLocale',
  ) as typeof import('../../../__fixtures__/toolCallLocale');
  return {
    ...jest.requireActual('@librechat/client'),
    useLocalize: () => localize,
  };
});

const chrome: ToolCallChrome = {
  localize: translate,
  mcpServerNames: ['canvas-drop'],
  mcpIconUrl: () => undefined,
  bindMCPOAuth: () => Promise.resolve({ success: true }),
  bindActionOAuth: () => Promise.resolve({ success: true }),
  openUrl: () => undefined,
  logError: () => undefined,
  renderProgress: ({ finishedText, inProgressText }) => <div>{finishedText || inProgressText}</div>,
  renderInfo: () => null,
  renderIcon: () => null,
  renderAttachments: () => null,
};

const AUTH_URL = 'https://canvas.example.com/authorize?state=abc';

/** The sign-in call as the saved message holds it once the turn is over. */
const renderSavedSignInCall = (expiresAt?: number, hostChrome: ToolCallChrome = chrome) =>
  render(
    <MessagePartsHostProvider
      host={createMessagePartsHost({ useToolCallChrome: () => hostChrome })}
    >
      <ToolCall
        name="sign_in_mcp_canvas-drop"
        args=""
        output='The user is asked to sign in to "canvas-drop" with the button shown under this call.'
        initialProgress={1}
        isSubmitting={false}
        auth={AUTH_URL}
        expiresAt={expiresAt}
      />
    </MessagePartsHostProvider>,
  );

/** Fork (snotra): the sign-in button of a prompted call outlives the turn, until it expires. */
describe('ToolCall with a prompted sign-in, after the turn', () => {
  it('keeps the sign-in button under the finished call while the prompt is open', async () => {
    renderSavedSignInCall(Date.now() + 60_000);

    expect(await screen.findByText('Sign in to canvas.example.com')).toBeInTheDocument();
  });

  it('drops the button once the prompt has expired', () => {
    renderSavedSignInCall(Date.now() - 1);

    expect(screen.queryByText('Sign in to canvas.example.com')).not.toBeInTheDocument();
  });

  it('shows no button under a finished call whose prompt has no expiry', () => {
    renderSavedSignInCall(undefined);

    expect(screen.queryByText('Sign in to canvas.example.com')).not.toBeInTheDocument();
  });

  it('drops the button once the server reports the user connected', () => {
    const useMCPServerConnected = jest.fn(() => true);

    renderSavedSignInCall(Date.now() + 60_000, { ...chrome, useMCPServerConnected });

    expect(useMCPServerConnected).toHaveBeenCalledWith('canvas-drop', true);
    expect(screen.queryByText('Sign in to canvas.example.com')).not.toBeInTheDocument();
  });

  it('keeps the button while the server is not connected yet', async () => {
    const useMCPServerConnected = jest.fn(() => false);

    renderSavedSignInCall(Date.now() + 60_000, { ...chrome, useMCPServerConnected });

    expect(await screen.findByText('Sign in to canvas.example.com')).toBeInTheDocument();
  });

  describe('when the prompt expires while the button is shown', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('drops the button at the expiry, without another render', () => {
      renderSavedSignInCall(Date.now() + 1_000);
      expect(screen.getByText('Sign in to canvas.example.com')).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(1_001);
      });

      expect(screen.queryByText('Sign in to canvas.example.com')).not.toBeInTheDocument();
    });
  });
});
