import {
  HookRegistry,
  createToolPolicyHook,
  TOOL_APPROVAL_EXECUTION_SCOPE_CONFIG_KEY,
} from '@librechat/agents';
import type { TToolApprovalPolicy } from 'librechat-data-provider';
import type { HookCallback } from '@librechat/agents';
import type { ResolvedToolApprovalHook, ToolApprovalHookContext } from './hooks';
import type { ToolApprovalAutoModeWiring } from '~/snotra/toolApprovalAutoMode';
import type { MCPToolAlias } from '~/tools/classification';
import { createHumanOnlyHook, UNKNOWN_ASK_SOURCE } from '~/snotra/toolApprovalAutoMode';
import { isHITLEnabled, keepOnlyDenials, mapToolApprovalPolicy } from './policy';
import { SEND_MESSAGE, START_SESSION } from '../sessions/contract';
import { buildToolApprovalHooks } from './hooks';
import { EDIT_FILE_TOOL_NAME } from '../tools';
import { normalizeEditArgs } from '../edits';

/** Fork (snotra) tool-approval-auto-mode: the source of the static policy's cards, as the judge reads it. */
export const YAML_ASK_SOURCE = 'yaml';
const SESSION_REVIEW_ASK_SOURCE = 'hook:session-review';

/** Stable across resumes; the job epoch separates edits that reuse a response id. */
export function buildToolApprovalExecutionConfig(
  responseMessageId: string,
  jobCreatedAt?: number,
): { [TOOL_APPROVAL_EXECUTION_SCOPE_CONFIG_KEY]: string } {
  return {
    [TOOL_APPROVAL_EXECUTION_SCOPE_CONFIG_KEY]: JSON.stringify([
      responseMessageId,
      jobCreatedAt ?? null,
    ]),
  };
}

/**
 * The HITL fragment spread onto a `RunConfig` when tool approval is enabled.
 *
 * The policy hooks apply to every caller. Only callers that support pause/resume
 * also attach the `humanInTheLoop` switch and the durable checkpointer.
 * The checkpointer is resolved separately (it's an async, process-wide singleton)
 * and merged into `graphConfig.compileOptions` at the call site.
 */
export interface HITLRunWiring {
  humanInTheLoop: {
    enabled: true;
    /** Fork (snotra) tool-approval-auto-mode: the judge that decides asks before a card. */
    arbiter?: ToolApprovalAutoModeWiring['arbiter'];
    arbiterTimeoutMs?: number;
  };
  hooks: HookRegistry;
  /** Adds aliases discovered while a lazy subagent resolves. */
  addMCPToolAliases: (
    aliases: readonly MCPToolAlias[],
    policy: TToolApprovalPolicy | undefined,
  ) => void;
}

/**
 * Assemble tool-approval policy hooks and optional interactive HITL wiring, or
 * `undefined` when the policy is disabled. Non-resumable callers attach only
 * `hooks`; the SDK denies `ask` rather than pausing without a resume surface.
 *
 * The returned `hooks` registry carries the static-config `PreToolUse` policy hook built
 * from {@link mapToolApprovalPolicy} (an enabled policy with no allow/deny/ask lists falls
 * through to `mode: 'default'`, i.e. every tool prompts — the safe default for "HITL on,
 * nothing else specified"), PLUS any host-registered programmatic hooks
 * ({@link registerToolApprovalHook}) resolved against `context`. The static hook is
 * registered first as the baseline; host hooks layer after it. Decisions fold in the SDK
 * as `deny` > `ask` > `allow`, so a host hook can only TIGHTEN the configured policy.
 */
export function buildHITLRunWiring(
  policy: TToolApprovalPolicy | undefined,
  context: ToolApprovalHookContext = {},
  mcpToolAliases: readonly MCPToolAlias[] = [],
  resolvedProgrammaticHooks?: readonly ResolvedToolApprovalHook[],
  nativeEditFileAgentIds: ReadonlySet<string> = new Set(),
  sessionReview?: HookCallback<'PreToolUse'>,
  /** Calls the static policy can deny but never asks about, such as a sign-in tool's. */
  exempt?: (input: Parameters<HookCallback<'PreToolUse'>>[0]) => boolean,
  /** Fork (snotra) tool-approval-auto-mode of this run, when on and its judge loaded. */
  autoMode?: ToolApprovalAutoModeWiring,
): HITLRunWiring | undefined {
  if (!isHITLEnabled(policy)) {
    return undefined;
  }

  const normalizeInput = (input: Parameters<HookCallback<'PreToolUse'>>[0]['toolInput']) => {
    if (typeof input.path !== 'string' || input.path.length === 0) return 'path is required';
    const edits = normalizeEditArgs(input);
    if (typeof edits === 'string') return edits;
    const normalized: typeof input = { ...input, edits };
    delete normalized.old_text;
    delete normalized.new_text;
    delete normalized.replace_all;
    return normalized;
  };
  const withNormalizedEdits =
    (hook: HookCallback<'PreToolUse'>): HookCallback<'PreToolUse'> =>
    async (input, signal) => {
      if (
        input.toolName !== EDIT_FILE_TOOL_NAME ||
        input.executingAgentId == null ||
        !nativeEditFileAgentIds.has(input.executingAgentId)
      ) {
        return hook(input, signal);
      }
      const normalized = normalizeInput(input.toolInput);
      if (typeof normalized === 'string') return { decision: 'deny', reason: normalized };
      /** A fresh updatedInput would supersede the checkpointed proposal on approval replay. */
      Object.assign(input.toolInput, normalized);
      delete input.toolInput.old_text;
      delete input.toolInput.new_text;
      delete input.toolInput.replace_all;
      const result = await hook(input, signal);
      if (result?.updatedInput == null) return result;
      const updatedInput = normalizeInput(result.updatedInput);
      if (typeof updatedInput === 'string') return { decision: 'deny', reason: updatedInput };
      return { ...result, updatedInput };
    };
  const registry = new HookRegistry();
  /**
   * Fork (snotra) tool-approval-auto-mode: each hook registers with the source the judge reads
   * (`yaml`, `annotation`, `hook:<module>`), and its asks are recorded per call in registration
   * order, the order the SDK folds them into `askedBy`.
   */
  const askSources = autoMode?.askSources;
  let registered = 0;
  const registerPreToolUse = (source: string, hook: HookCallback<'PreToolUse'>): void => {
    const order = registered++;
    registry.register('PreToolUse', {
      hooks: [
        askSources == null
          ? hook
          : async (input, signal) => {
              const output = await hook(input, signal);
              if (output?.decision === 'ask') askSources.record(input.toolUseId, order, source);
              return output;
            },
      ],
    });
  };
  if (askSources != null) {
    // Calls the judge never saw (a denial, a humanOnly card) leave nothing once the run ends.
    const forget = async () => {
      askSources.clear();
      return {};
    };
    registry.register('Stop', { hooks: [forget] });
    registry.register('StopFailure', { hooks: [forget] });
  }
  let activePolicy: TToolApprovalPolicy | undefined = policy;
  const aliases = [...mcpToolAliases];
  if (autoMode != null && autoMode.humanOnly.length > 0) {
    // `aliases` grows with addMCPToolAliases: the hook reads the live list.
    registerPreToolUse(YAML_ASK_SOURCE, createHumanOnlyHook(autoMode.humanOnly, aliases));
  }
  const registeredAliases = new Set(
    aliases.map(({ name, aliasName }) => `${name}\u0000${aliasName}`),
  );
  if (sessionReview) {
    registerPreToolUse(SESSION_REVIEW_ASK_SOURCE, (input, signal) =>
      input.toolName === SEND_MESSAGE || input.toolName === START_SESSION
        ? sessionReview(input, signal)
        : {},
    );
  }
  // Static config-driven policy (mode/allow/deny/ask) — the baseline.
  registerPreToolUse(
    YAML_ASK_SOURCE,
    withNormalizedEdits(async (input, signal) => {
      const callPolicy = exempt?.(input) ? keepOnlyDenials(activePolicy) : activePolicy;
      return createToolPolicyHook(mapToolApprovalPolicy(callPolicy, input.toolName) ?? {})(
        input,
        signal,
      );
    }),
  );

  // Host-registered programmatic hooks — context-aware, layered after the static-policy hook.
  const programmaticHooks = resolvedProgrammaticHooks ?? buildToolApprovalHooks(context);
  for (const { hook, matcher, source = UNKNOWN_ASK_SOURCE } of programmaticHooks) {
    if (matcher == null) {
      registerPreToolUse(source, withNormalizedEdits(hook));
      continue;
    }
    let regex: RegExp | null = null;
    try {
      regex = new RegExp(matcher);
    } catch {
      regex = null;
    }
    const compiled = regex;
    registerPreToolUse(
      source,
      withNormalizedEdits(async (input, signal) => {
        if (compiled == null) {
          return {};
        }
        if (compiled.test(input.toolName)) {
          return hook(input, signal);
        }
        for (const { name, aliasName } of aliases) {
          if (name !== input.toolName) {
            continue;
          }
          if (compiled.test(aliasName)) {
            return hook(input, signal);
          }
        }
        return {};
      }),
    );
  }

  return {
    humanInTheLoop:
      autoMode != null
        ? { enabled: true, arbiter: autoMode.arbiter, arbiterTimeoutMs: autoMode.arbiterTimeoutMs }
        : { enabled: true },
    hooks: registry,
    addMCPToolAliases(newAliasCandidates, updatedPolicy) {
      const newAliases = newAliasCandidates.filter(({ name, aliasName }) => {
        const key = `${name}\u0000${aliasName}`;
        if (registeredAliases.has(key)) {
          return false;
        }
        registeredAliases.add(key);
        return true;
      });
      if (newAliases.length === 0) {
        return;
      }
      aliases.push(...newAliases);
      activePolicy = updatedPolicy;
    },
  };
}
