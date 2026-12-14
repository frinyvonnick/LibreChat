import { isToolErrorOutput } from 'librechat-data-provider';
import type { ToolRenderer } from '@librechat/chat/components';
import CanvasPageCard from './CanvasPageCard';

/**
 * Fork (snotra) L2: a canvas-drop tool call keeps the card `render` draws, followed by the
 * page card. `Part.tsx` only routes the names `matchCanvasDropTool` recognizes here.
 */
export function withCanvasPageCard(render: ToolRenderer): ToolRenderer {
  return function renderCanvasDropTool(props) {
    const { toolCall } = props;
    const output = typeof toolCall.output === 'string' ? toolCall.output : '';
    const failed = toolCall.runStepStatus === 'failed' || isToolErrorOutput(output);
    return (
      <>
        {render(props)}
        <CanvasPageCard name={toolCall.name} args={toolCall.args} output={output} failed={failed} />
      </>
    );
  };
}
