/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { initEnglish } from '../../../__fixtures__/i18n';
import FileAuthoringCall from '../FileAuthoringCall';

beforeAll(initEnglish);

jest.mock('../ProgressText', () => ({
  __esModule: true,
  default: ({
    phase,
    inProgressText,
    finishedText,
    icon,
  }: {
    phase: 'running' | 'completed' | 'cancelled' | 'failed';
    inProgressText: string;
    finishedText: string;
    icon: React.ReactNode;
  }) => (
    <div data-testid="progress-text">
      {icon}
      {phase === 'running' ? inProgressText : finishedText}
    </div>
  ),
}));

jest.mock('../CodeWindowHeader', () => ({
  __esModule: true,
  default: ({ language, label }: { language: string; label?: string }) => (
    <div data-testid="code-window-header" data-language={language} data-label={label} />
  ),
}));

jest.mock('../Attachment', () => ({
  __esModule: true,
  ...jest.requireActual('../Attachment'),
  AttachmentGroup: () => <div data-testid="attachment-group" />,
}));

jest.mock('../useLazyHighlight', () => {
  const { useState, useEffect } = jest.requireActual<typeof import('react')>('react');
  /** Mirrors the real hook's two-phase contract: the render that changed
   *  `code` still shows the previous highlight (or null), and the new
   *  nodes commit in a later passive effect. */
  const useMockLazyHighlight = (code?: string) => {
    const [highlighted, setHighlighted] = useState<string[] | null>(null);
    useEffect(() => {
      setHighlighted(code == null ? null : [code]);
    }, [code]);
    return highlighted;
  };
  return { __esModule: true, default: useMockLazyHighlight };
});

jest.mock('../useToolCallState', () => ({
  __esModule: true,
  /** Mirrors the real hook: options object in, a single `phase` out. */
  default: ({ initialProgress }: { initialProgress: number }) => ({
    showCode: true,
    toggleCode: jest.fn(),
    expandStyle: {},
    expandRef: { current: null },
    progress: initialProgress,
    phase: initialProgress < 1 ? 'running' : 'completed',
  }),
}));

/** Fork (snotra) live-file-write: a listed agent's attached `create_file` names its content `text`. */
describe('FileAuthoringCall with the content named text', () => {
  it('streams the text field like content', () => {
    render(
      <FileAuthoringCall
        toolName="create_file"
        initialProgress={0.5}
        isSubmitting={true}
        args={'{"overwrite":false,"path":"workspace/a.gd","text":"extends Node\\nfunc so far'}
        output=""
      />,
    );
    expect(screen.getByText(/func so far/)).toBeInTheDocument();
  });
});
