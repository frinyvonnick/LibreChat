import React from 'react';
import { RecoilRoot } from 'recoil';
import { render } from '@testing-library/react';
import { ContentTypes } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TMessageContentParts } from 'librechat-data-provider';
import Part from '../Part';

jest.mock('~/components/Messages/Content/Error/register', () => ({}));
jest.mock('../toolCallSlots', () => ({}));
jest.mock('@librechat/chat/components', () => ({
  ...jest.requireActual('@librechat/chat/components'),
  ToolCall: ({ name }: { name: string }) => <div data-testid="tool-call">{name}</div>,
}));

const agentCall = (name: string) =>
  ({
    type: ContentTypes.TOOL_CALL,
    [ContentTypes.TOOL_CALL]: {
      id: 'call_1',
      name,
      args: '{"id":"cnv_1"}',
      output: '{"canvasId":"cnv_1","url":"https://essai.yvonnickfrin.page/"}',
      progress: 1,
    },
  }) as unknown as TMessageContentParts;

const renderPart = (part: TMessageContentParts) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecoilRoot>
        <Part part={part} isSubmitting={false} showCursor={false} isCreatedByUser={false} />
      </RecoilRoot>
    </QueryClientProvider>,
  );

/**
 * Fork (snotra): canvas-drop calls draw the tool card of the chat package only. The page card
 * and its frame are retired: the canvas-drop MCP App shows the page.
 */
describe('Part with canvas-drop tool calls', () => {
  it.each(['deploy_canvas_mcp_canvas-drop', 'get_canvas_mcp_canvas-drop'])(
    'draws only the tool card for %s',
    (name) => {
      const { container, getAllByTestId } = renderPart(agentCall(name));

      expect(getAllByTestId('tool-call')).toHaveLength(1);
      expect(container.querySelector('iframe')).toBeNull();
      expect(container.textContent).not.toMatch(/canvas_page/);
    },
  );
});
