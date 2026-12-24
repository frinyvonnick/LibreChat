import type { SubagentUpdateEvent } from 'librechat-data-provider';
import type { StreamState, StepEffect } from '../core/stream/state';
import { subagentProgressKey } from '../core/stream/state';

/**
 * Fork (snotra): the subagents a subagent starts, such as the copies a specialist sends on each
 * part of a wide search. The SDK sends their updates to the same stream as the child's, but
 * their `parentToolCallId` names a call of the child, never a call of the message: upstream
 * looked for it among the message parts only, kept the updates waiting for good, and their cards
 * in the child panel stayed on « Démarrage… » while they worked. The key of such a card lives in
 * `childPanelKey.ts`.
 */

/**
 * The run of the subagent that started this one, when it is not the message's agent. The SDK
 * closes each ancestry with the update's own entry, so the starter is the entry before it.
 */
export function starterSubagentRunId(payload: SubagentUpdateEvent): string | undefined {
  const ancestry = payload.ancestry ?? [];
  if (ancestry.length < 2) {
    return undefined;
  }
  return ancestry[ancestry.length - 2]?.subagentRunId;
}

/**
 * The invocation of a subagent started by a subagent: its card in the starter's panel, once the
 * starter is claimed; `undefined` while it must wait; `null` when the update is not such a
 * subagent and upstream routes it against the message.
 */
export function resolveNestedInvocationKey(
  state: StreamState,
  payload: SubagentUpdateEvent,
): string | undefined | null {
  const starterRunId = starterSubagentRunId(payload);
  if (starterRunId == null) {
    return null;
  }
  const starterKey = state.subagentInvocations.get(starterRunId);
  if (starterKey == null || !payload.parentToolCallId) {
    return undefined;
  }
  const invocationKey = subagentProgressKey(starterKey, payload.parentToolCallId, 0);
  state.subagentInvocations.set(payload.subagentRunId, invocationKey);
  state.claimedInvocations.add(invocationKey);
  return invocationKey;
}

/**
 * Releases, in arrival order, the subagents that waited for the subagent of `claimed`, and
 * theirs in turn: a copy that finished before its starter was known gets no later update to
 * release it. The waiting events are taken out of their buffer, so a message sync that already
 * listed that buffer finds it empty.
 */
export function releaseWaitingSubagents(
  state: StreamState,
  claimed: SubagentUpdateEvent,
): StepEffect[] {
  const effects: StepEffect[] = [];
  const starters = [claimed.subagentRunId];
  while (starters.length > 0) {
    const starterRunId = starters.shift();
    for (const [subagentRunId, pending] of [...state.pendingSubagents.entries()]) {
      const first = pending.events[0];
      if (first == null || starterSubagentRunId(first) !== starterRunId) {
        continue;
      }
      const invocationKey = resolveNestedInvocationKey(state, first);
      if (invocationKey == null) {
        continue;
      }
      state.pendingSubagents.delete(subagentRunId);
      effects.push({ type: 'subagent', invocationKey, events: pending.events.splice(0) });
      starters.push(subagentRunId);
    }
  }
  return effects;
}
