/**
 * Fork (snotra) programmatic-tool-approval: the turn's approval hooks reach the tools a script
 * calls through `run_tools_with_code` / `run_tools_with_bash`.
 *
 * LibreChat runs tools by event: the host, not the SDK's ToolNode, invokes the script tool, and
 * its tool-call config carried no `hookContext`. The SDK's bridge then skipped every
 * `PreToolUse` hook, so a script reached a tool in `ask` or `deny`. With the registry, the bridge
 * refuses both: it cannot raise a card in the middle of a script.
 *
 * Fork (snotra) tool-approval-auto-mode: a script's call goes under a card like a direct one, but
 * the run's judge decides first. The judge only loosens, so it is consulted where the bridge
 * refuses in block — on an `ask` a human may grant — and never for a `humanOnly` card.
 */
import { HookRegistry, executeHooks } from '@librechat/agents';
import type {
  EventHandler,
  PreToolUseHookOutput,
  ProgrammaticHookContext,
  SubagentExecutionContext,
  ToolExecuteBatchRequest,
} from '@librechat/agents';
import type { ToolApprovalArbiter, ToolApprovalArbiterRequest } from './toolApprovalAutoMode';

/** The configurable key the turn's hook registry travels under, from the run to the handler. */
const APPROVAL_HOOKS_KEY = 'snotraProgrammaticApprovalHooks';

/** Fork (snotra) tool-approval-auto-mode: the judge of one run, as `buildHITLRunWiring` builds it. */
export interface ProgrammaticApprovalJudge {
  /** Absent when the auto mode is off or its judge did not load: then every ask keeps its card. */
  arbiter?: ToolApprovalArbiter;
  arbiterTimeoutMs?: number;
}

/**
 * Runs the turn's hooks and puts the run's judge in front of every `ask` a human could grant.
 *
 * The bridge folds the registry it is handed and refuses whatever comes back as `ask`, so the
 * judge is consulted inside that fold: the derived registry holds one gate that runs the turn's
 * hooks, then asks the judge about the aggregate. A `deny`, a `humanOnly` ask, and an `allow` pass
 * through untouched — the judge is never consulted for them, and never loosens a denial.
 */
function withRunJudge(outer: HookRegistry, judge: ProgrammaticApprovalJudge): HookRegistry {
  const timeoutMs = judge.arbiterTimeoutMs;
  const gate: PreToolUseHookOutput = {};
  const registry = new HookRegistry();
  registry.register('PreToolUse', {
    hooks: [
      async (input, signal) => {
        const asked = await executeHooks({
          registry: outer,
          input,
          sessionId: input.runId,
          matchQuery: input.toolName,
          signal,
        });
        if (asked == null) return gate;
        const { updatedInput } = asked;
        if (asked.decision === 'deny') {
          return {
            decision: 'deny',
            ...(asked.reason == null ? {} : { reason: asked.reason }),
            ...(updatedInput == null ? {} : { updatedInput }),
          };
        }
        if (asked.decision !== 'ask') {
          return updatedInput == null ? gate : { updatedInput };
        }
        /** A humanOnly card stays a human's: the judge is not asked, and cannot loosen it. */
        if (asked.requiresHuman === true) {
          return {
            decision: 'ask',
            ...(asked.reason == null ? {} : { reason: asked.reason }),
            requiresHuman: true,
          };
        }
        const request: ToolApprovalArbiterRequest = {
          toolName: input.toolName,
          toolUseId: input.toolUseId,
          toolInput: input.toolInput,
          ...(asked.reason == null ? {} : { reason: asked.reason }),
          askedBy: asked.askedBy ?? [],
          runId: input.runId,
          ...(input.threadId == null ? {} : { threadId: input.threadId }),
          ...(input.agentId == null ? {} : { agentId: input.agentId }),
        };
        const arbiter = judge.arbiter;
        if (arbiter == null) return { decision: 'ask', reason: asked.reason };
        let verdict;
        try {
          verdict = await arbiter(request, {
            signal:
              timeoutMs == null
                ? signal
                : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          });
        } catch {
          /** A judge that never answered leaves the card it would have had. */
          verdict = { decision: 'ask' as const };
        }
        if (verdict.decision === 'allow') {
          return updatedInput == null ? gate : { updatedInput };
        }
        return {
          decision: 'ask',
          reason: verdict.reason ?? asked.reason,
          ...(updatedInput == null ? {} : { updatedInput }),
        };
      },
    ],
  });
  return registry;
}

/** Hands the turn's hook registry to the tool handler, on every batch it receives. */
export function withProgrammaticToolApproval(
  handler: EventHandler,
  hooks: HookRegistry | undefined,
  judge?: ProgrammaticApprovalJudge,
): EventHandler {
  if (hooks == null) return handler;
  const registry = judge?.arbiter == null ? hooks : withRunJudge(hooks, judge);
  return {
    handle: (event, data, metadata, graph) => {
      const batch = data as ToolExecuteBatchRequest;
      return handler.handle(
        event,
        { ...batch, configurable: { ...batch.configurable, [APPROVAL_HOOKS_KEY]: registry } },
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
