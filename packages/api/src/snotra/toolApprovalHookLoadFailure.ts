/**
 * Fork (snotra) hook-failure-denies: a tool-approval hook module that fails to load denies the
 * tools its matcher covers, instead of vanishing.
 *
 * Upstream `loadToolApprovalHooks` logs a bad entry (module that does not import, export that is
 * not a builder, builder that returns no factory, matcher that does not compile) and skips it:
 * every tool the hook guarded then runs on the static policy alone. With `mode: bypass` and the
 * `git-push-ask.mjs` hook, a broken module meant a `git push` from an agent with no approval card.
 * Here each failed entry leaves a stand-in hook on the same matcher that answers `deny`, naming the
 * module, so the failure shows in the chat on the first guarded call and nothing else stops. A
 * matcher that does not compile cannot say which tools it covered: its stand-in covers them all.
 *
 * The stand-ins live in their own list, read by `buildToolApprovalHooks` with the registered hooks;
 * the loader keeps the returned unregister with its batch, so a config reload drops them, and
 * `clearToolApprovalHooks` clears them with the registered hooks.
 */
import type { HookCallback } from '@librechat/agents';

interface FailedHookEntry {
  module: string;
  matcher?: string;
}

/**
 * The shape of `ResolvedToolApprovalHook` that a stand-in fills, written here: importing it from
 * `hooks.ts`, which reads this list, would close an import cycle.
 */
interface FailedHookStandIn {
  hook: HookCallback<'PreToolUse'>;
  matcher?: string;
}

const failedHookStandIns: FailedHookStandIn[] = [];

function compiles(pattern: string): boolean {
  try {
    void new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** Leaves a stand-in that denies what the failed entry would have judged; returns its unregister. */
export function denyToolsOfFailedHookModule(entry: FailedHookEntry): () => void {
  const reason = `Tool-approval hook "${entry.module}" failed to load; the calls it guards are denied until it loads.`;
  const standIn: FailedHookStandIn = {
    hook: async () => ({ decision: 'deny', reason }),
    matcher: entry.matcher != null && compiles(entry.matcher) ? entry.matcher : undefined,
  };
  failedHookStandIns.push(standIn);
  return () => {
    const index = failedHookStandIns.indexOf(standIn);
    if (index >= 0) {
      failedHookStandIns.splice(index, 1);
    }
  };
}

/** Drops every stand-in, as `clearToolApprovalHooks` drops the registered hooks. */
export function clearFailedToolApprovalHookStandIns(): void {
  failedHookStandIns.length = 0;
}

/** The stand-ins of the entries that failed to load, in load order. */
export function failedToolApprovalHookStandIns(): FailedHookStandIn[] {
  return [...failedHookStandIns];
}
