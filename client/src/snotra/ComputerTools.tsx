import { useId } from 'react';
import { Checkbox } from '@librechat/client';
import { useFormContext, useWatch } from 'react-hook-form';
import { COMPUTER_TOOL_NAMES, isComputerToolWithdrawn } from 'librechat-data-provider';
import type { AgentToolOptions } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { AgentForm } from '~/common';
import { useLocalize } from '~/hooks';

/** A checked box leaves no trace, so an agent that keeps every tool saves what it always did. */
function withComputerTool(
  toolOptions: AgentToolOptions,
  toolName: string,
  checked: boolean,
): AgentToolOptions {
  const { enabled: _enabled, ...rest } = toolOptions[toolName] ?? {};
  const updated = { ...toolOptions };
  if (!checked) {
    updated[toolName] = { ...rest, enabled: false };
  } else if (Object.keys(rest).length > 0) {
    updated[toolName] = rest;
  } else {
    delete updated[toolName];
  }
  return updated;
}

/**
 * Fork (snotra): one box per tool of the PC, as the builder lists an MCP server's tools. Every
 * box starts checked; an unchecked tool is neither offered to the model nor run by the server.
 */
export default function ComputerTools() {
  const titleId = useId();
  const localize = useLocalize();
  const { control, getValues, setValue } = useFormContext<AgentForm>();
  const toolOptions = useWatch({ control, name: 'tool_options' });

  return (
    <div className="flex flex-col gap-2" role="group" aria-labelledby={titleId}>
      <h3 id={titleId} className="text-text-primary text-sm font-medium">
        {localize('com_snotra_computer_tools_title')}
      </h3>
      {COMPUTER_TOOL_NAMES.map((toolName) => {
        const label = localize(`com_snotra_computer_tool_${toolName}` as TranslationKeys);
        return (
          <label key={toolName} className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              data-testid={`computer-tool-${toolName}`}
              aria-label={label}
              checked={!isComputerToolWithdrawn(toolOptions, toolName)}
              onCheckedChange={(checked) =>
                setValue(
                  'tool_options',
                  withComputerTool(getValues('tool_options') ?? {}, toolName, checked === true),
                  { shouldDirty: true },
                )
              }
            />
            <span className="text-text-primary">{label}</span>
            <code className="text-text-secondary text-xs">{toolName}</code>
          </label>
        );
      })}
    </div>
  );
}
