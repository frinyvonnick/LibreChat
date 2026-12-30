/**
 * Fork (snotra) programmatic-tool-approval: the turn's approval hooks reach the tools a script
 * calls through `run_tools_with_code` / `run_tools_with_bash`.
 *
 * LibreChat runs tools by event: the host, not the SDK's ToolNode, invokes the script tool, and
 * its tool-call config carried no `hookContext`. The SDK's bridge then skipped every
 * `PreToolUse` hook, so a script reached a tool in `ask` or `deny`. With the registry, the bridge
 * refuses both: it cannot raise a card in the middle of a script.
 */
import type {
  EventHandler,
  HookRegistry,
  ProgrammaticHookContext,
  SubagentExecutionContext,
  ToolExecuteBatchRequest,
} from '@librechat/agents';

/** The configurable key the turn's hook registry travels under, from the run to the handler. */
const APPROVAL_HOOKS_KEY = 'snotraProgrammaticApprovalHooks';

/** Hands the turn's hook registry to the tool handler, on every batch it receives. */
export function withProgrammaticToolApproval(
  handler: EventHandler,
  hooks: HookRegistry | undefined,
): EventHandler {
  if (hooks == null) return handler;
  return {
    handle: (event, data, metadata, graph) => {
      const batch = data as ToolExecuteBatchRequest;
      return handler.handle(
        event,
        { ...batch, configurable: { ...batch.configurable, [APPROVAL_HOOKS_KEY]: hooks } },
        metadata,
        graph,
      );
    },
  };
}

/** The bridge's hook context for a script call, or nothing when the turn has no registry. */
export function programmaticHookContext(
  configurable: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  executionContext: SubagentExecutionContext | undefined,
  agentId: string | undefined,
): ProgrammaticHookContext | undefined {
  const registry = configurable?.[APPROVAL_HOOKS_KEY] as HookRegistry | undefined;
  if (registry == null) return undefined;
  return {
    registry,
    // A failing hook already denies (fork: approval-hook failure denies).
    failClosedOnHookError: false,
    runId: typeof metadata?.run_id === 'string' ? metadata.run_id : '',
    threadId: typeof metadata?.thread_id === 'string' ? metadata.thread_id : undefined,
    agentId,
    executionContext,
  };
}
