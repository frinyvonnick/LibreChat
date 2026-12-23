import { render, screen } from '@testing-library/react';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import ShutdownResumeText, { isShutdownResumeText } from '../ShutdownResumeText';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

describe('ShutdownResumeText (fork snotra)', () => {
  it('shows the resume message greyed out, in the person’s language', () => {
    render(<ShutdownResumeText />);

    const shown = screen.getByText('com_ui_shutdown_resume');
    expect(shown).toHaveClass('text-text-secondary');
  });

  it('tells the exact resume message from any other text', () => {
    expect(isShutdownResumeText(SHUTDOWN_RESUME_INPUT)).toBe(true);
    expect(isShutdownResumeText(`${SHUTDOWN_RESUME_INPUT} merci`)).toBe(false);
    expect(isShutdownResumeText('Reprends là où tu en étais.')).toBe(false);
  });
});
