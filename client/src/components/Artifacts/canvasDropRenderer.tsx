import { createContext, useContext } from 'react';
import { ContentTypes, isToolErrorOutput } from 'librechat-data-provider';
import type { TMessageContentParts } from 'librechat-data-provider';
import type { ToolRenderer } from '@librechat/chat/components';
import { matchCanvasDropTool } from './canvasDropTools';
import CanvasPageCard from './CanvasPageCard';

/**
 * Fork (snotra) L2: true under a fold (tool group, activity phase) that draws the page cards
 * of its calls outside its collapsible body, like its attachments: a collapsed body is not
 * mounted, so a card inside it would never show nor open the panel.
 */
export const CanvasPageCardsHoistedContext = createContext(false);

type CanvasDropCall = {
  name?: string | null;
  args?: unknown;
  output?: unknown;
  runStepStatus?: string;
};

function CanvasDropCallCard({ toolCall }: { toolCall: CanvasDropCall }) {
  const output = typeof toolCall.output === 'string' ? toolCall.output : '';
  const failed = toolCall.runStepStatus === 'failed' || isToolErrorOutput(output);
  return (
    <CanvasPageCard name={toolCall.name} args={toolCall.args} output={output} failed={failed} />
  );
}

/**
 * Fork (snotra) L2: a canvas-drop tool call keeps the card `render` draws, followed by the
 * page card, unless a fold above draws it. `Part.tsx` only routes the names
 * `matchCanvasDropTool` recognizes here.
 */
export function withCanvasPageCard(render: ToolRenderer): ToolRenderer {
  return function renderCanvasDropTool(props) {
    return (
      <>
        {render(props)}
        <HoistableCanvasPageCard toolCall={props.toolCall} />
      </>
    );
  };
}

function HoistableCanvasPageCard({ toolCall }: { toolCall: CanvasDropCall }) {
  const hoisted = useContext(CanvasPageCardsHoistedContext);
  return hoisted ? null : <CanvasDropCallCard toolCall={toolCall} />;
}

/** Fork (snotra) L2: the page cards of a fold's calls, drawn outside its collapsible body. */
export function CanvasPageCards({
  parts,
}: {
  parts: ReadonlyArray<TMessageContentParts | undefined>;
}) {
  const hoisted = useContext(CanvasPageCardsHoistedContext);
  if (hoisted) {
    return null;
  }
  return (
    <>
      {parts.map((part, position) => {
        if (part?.type !== ContentTypes.TOOL_CALL) {
          return null;
        }
        const toolCall = part[ContentTypes.TOOL_CALL] as
          | (CanvasDropCall & { id?: string })
          | undefined;
        if (toolCall == null || matchCanvasDropTool(toolCall.name) == null) {
          return null;
        }
        return <CanvasDropCallCard key={toolCall.id ?? position} toolCall={toolCall} />;
      })}
    </>
  );
}
