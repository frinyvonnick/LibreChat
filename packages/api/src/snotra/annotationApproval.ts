import { Constants } from 'librechat-data-provider';
import type { MCPToolAnnotations } from './toolAnnotations';
import type { ToolApprovalHook } from '~/agents/hitl/hooks';
import { annotationsAskForApproval, recallMCPToolAnnotations, hasNoHint } from './toolAnnotations';
import { matchesToolApprovalPatterns } from '~/agents/hitl/policy';
import { registerToolApprovalHook } from '~/agents/hitl/hooks';

/**
 * Snotra fork: the `PreToolUse` hook that turns MCP tool annotations into an approval card
 * (rule in `./toolAnnotations`). It can only add a card: in `bypass` mode a read-only tool
 * passes, in `default` mode the static policy still asks for every unlisted tool. A yaml
 * `allow` rule silences it, a yaml `ask` or `deny` rule wins anyway in the SDK fold. An
 * agent's own `approval_mode` on the tool, an explicit choice, silences it too: the agent
 * session hook (`~/agents/hitl/modes`) then decides alone.
 *
 * A missing record never passes for a safe tool: an MCP tool that no catalog load recorded for
 * the user, or a run without a user, asks like a tool without annotations. Only the synthetic
 * sign-in tools (`~/mcp/signin`) are left to the configured policy.
 */
/** The card reasons this hook writes; approval-card telemetry tells them from a hook's own. */
export const ANNOTATION_APPROVAL_REASONS = {
  destructive: 'This tool may change or delete data.',
  openWorld: 'This tool may reach outside services.',
  unannotated: 'This tool does not say whether it is safe to run.',
} as const;
const REASON = ANNOTATION_APPROVAL_REASONS;

function reasonFor(annotations: MCPToolAnnotations | null): string {
  if (hasNoHint(annotations)) {
    return REASON.unannotated;
  }
  return annotations?.destructiveHint !== false ? REASON.destructive : REASON.openWorld;
}

/** What this hook reads of an agent; `~/agents/hitl/modes` passes its `AgentApprovalSource`, which fits. */
interface AgentToolModes {
  id: string;
  tool_options?: Record<string, { approval_mode?: unknown } | undefined>;
}

/** Agent id → tool names its `tool_options` give an explicit `approval_mode`. */
const agentModeTools = new Map<string, Set<string>>();

/** Record which tools each agent of a run sets an `approval_mode` on (latest definition wins). */
export function rememberAgentToolApprovalModes(agents: readonly AgentToolModes[]): void {
  for (const agent of agents) {
    const tools = Object.entries(agent.tool_options ?? {})
      .filter(([, options]) => options?.approval_mode != null)
      .map(([name]) => name);
    agentModeTools.set(agent.id, new Set(tools));
  }
}

/** Drop every recorded agent mode. Test/teardown helper. */
export function forgetAgentToolApprovalModes(): void {
  agentModeTools.clear();
}

const SIGN_IN_PREFIXES = [
  `sign_in${Constants.mcp_delimiter}`,
  `sign_in_to_server${Constants.mcp_delimiter}`,
];

/**
 * Servers whose tools keep their own judge and never get a card from annotations. `computer`:
 * the PC pilot's judge already decides which gestures deserve a card, and a card on every click
 * or keystroke would make the computer unusable (decision of 30/12).
 */
const SERVERS_WITH_THEIR_OWN_JUDGE = ['computer'];

function isFromServerWithItsOwnJudge(toolName: string): boolean {
  return SERVERS_WITH_THEIR_OWN_JUDGE.some((server) =>
    toolName.endsWith(`${Constants.mcp_delimiter}${server}`),
  );
}

let unregister: (() => void) | undefined;

/**
 * Register the annotation hook once, process-wide. Its matcher selects MCP tool names, so the
 * admission check knows a run with MCP tools can pause. A tool no run of the user loaded from an
 * MCP catalog (a sign-in tool, a built-in) is left to the configured policy.
 */
export function registerMCPToolAnnotationApprovalHook(): void {
  unregister?.();
  const off = registerToolApprovalHook(
    (context): ToolApprovalHook => {
      const allow = context.appConfig?.endpoints?.agents?.toolApproval?.allow;
      return async (input) => {
        if (isFromServerWithItsOwnJudge(input.toolName)) {
          return {};
        }
        const agentId = input.executingAgentId;
        if (agentId != null && agentModeTools.get(agentId)?.has(input.toolName) === true) {
          return {};
        }
        const recalled = recallMCPToolAnnotations(context.userId, input.toolName);
        if (
          recalled === undefined &&
          SIGN_IN_PREFIXES.some((prefix) => input.toolName.startsWith(prefix))
        ) {
          return {};
        }
        const annotations = recalled ?? null;
        if (!annotationsAskForApproval(annotations ?? undefined)) {
          return {};
        }
        if (matchesToolApprovalPatterns(allow, input.toolName, true)) {
          return {};
        }
        return { decision: 'ask', reason: reasonFor(annotations) };
      };
    },
    // `annotation`: the source the auto mode judge reads for these cards.
    { matcher: `${Constants.mcp_delimiter}`, source: 'annotation' },
  );
  unregister = () => {
    off();
    unregister = undefined;
  };
}
