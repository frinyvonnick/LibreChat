import { useCallback, useEffect, useRef, useState } from 'react';
import { Target } from 'lucide-react';
import { useToastContext } from '@librechat/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Constants, QueryKeys, dataService, parseGoalCommand } from 'librechat-data-provider';
import type { TConversationGoal, TConversationGoalResponse } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import { useGoalAvailable } from './goalMenu';
import { useLocalize } from '~/hooks';

/** While a goal is active the server relaunches the agent on its own: poll to
 * show each relaunch and the final state. */
const ACTIVE_GOAL_POLL_MS = 5_000;

const hasConversation = (conversationId: string | null | undefined): conversationId is string =>
  conversationId != null && conversationId !== '' && conversationId !== Constants.NEW_CONVO;

export const conversationGoalQueryKey = (conversationId: string) =>
  [QueryKeys.conversationGoal, conversationId] as const;

function useConversationGoal(conversationId: string, available: boolean) {
  return useQuery({
    queryKey: conversationGoalQueryKey(conversationId),
    queryFn: () => dataService.getConversationGoal(conversationId),
    enabled: available && hasConversation(conversationId),
    refetchInterval: (data?: TConversationGoalResponse) =>
      data?.goal?.status === 'active' ? ACTIVE_GOAL_POLL_MS : false,
  });
}

/** The condition of a `/goal <condition>` just sent: the chip shows it while its
 * turn runs, before the server's goal is read back (the conversation may not
 * even exist yet). Any other message sent clears it. */
const pendingGoalQueryKey = [QueryKeys.conversationGoal, 'pending'] as const;

function usePendingGoal() {
  return useQuery<string | null>({
    queryKey: pendingGoalQueryKey,
    queryFn: () => null,
    enabled: false,
    initialData: null,
  });
}

function useClearConversationGoal(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => dataService.clearConversationGoal(conversationId),
    onSuccess: (response) => {
      queryClient.setQueryData(conversationGoalQueryKey(conversationId), response);
    },
  });
}

const STATUS_KEYS: Record<
  Exclude<TConversationGoal['status'], 'active' | 'cleared'>,
  TranslationKeys
> = {
  met: 'com_ui_goal_status_met',
  impossible: 'com_ui_goal_status_impossible',
  waiting_for_human: 'com_ui_goal_status_waiting_for_human',
  budget_exhausted: 'com_ui_goal_status_budget_exhausted',
  paused: 'com_ui_goal_status_paused',
};

/** `/goal` and `/goal clear` typed in the composer: read or stop the goal here
 * instead of sending them. Returns true when the text was such a command. Each
 * answers with a toast, since the chip alone may not change: `/goal` names the
 * goal's state and condition, `/goal clear` says it stopped, and with no goal a
 * toast says how to set one. A request that fails says so in an error toast. */
export function useGoalCommand(conversationId: string): (text: string) => boolean {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const queryClient = useQueryClient();
  const clear = useClearConversationGoal(conversationId);
  return useCallback(
    (text: string) => {
      const command = parseGoalCommand(text);
      queryClient.setQueryData(
        pendingGoalQueryKey,
        command?.kind === 'set' ? command.condition : null,
      );
      if (command == null || command.kind === 'set') {
        return false;
      }
      const show = (message: string) => showToast({ status: 'info', message });
      const showHowToSet = () => show(localize('com_ui_goal_none'));
      const showFailed = () =>
        showToast({ status: 'error', message: localize('com_ui_goal_command_failed') });
      if (!hasConversation(conversationId)) {
        showHowToSet();
        return true;
      }
      if (command.kind === 'clear') {
        void clear
          .mutateAsync()
          .then((response) => {
            if (response?.goal == null) {
              showHowToSet();
              return;
            }
            show(localize('com_ui_goal_cleared', { 0: response.goal.condition }));
          })
          .catch(showFailed);
        return true;
      }
      void queryClient
        .fetchQuery({
          queryKey: conversationGoalQueryKey(conversationId),
          queryFn: () => dataService.getConversationGoal(conversationId),
        })
        .then((response) => {
          const goal = response?.goal;
          if (goal == null || goal.status === 'cleared') {
            showHowToSet();
            return;
          }
          const label =
            goal.status === 'active'
              ? localize('com_ui_goal_active')
              : localize(STATUS_KEYS[goal.status]);
          show(localize('com_ui_goal_summary', { 0: label, 1: goal.condition }));
        })
        .catch(showFailed);
      return true;
    },
    [conversationId, clear, queryClient, showToast, localize],
  );
}

/** The composer's send, with `/goal` and `/goal clear` handled by `useGoalCommand` in the
 * primary composer: the form resets and no turn starts. Anything else goes to `submit`, and so
 * does everything when `/goal` does not work in this chat (`useGoalAvailable`) or when the
 * composer would refuse the send (`blocked`): its refusal comes first. */
export function useGoalCommandGate<Result>({
  conversationId,
  endpoint,
  index,
  blocked,
  methods,
  submit,
}: {
  conversationId: string;
  endpoint: string | null | undefined;
  index: number;
  blocked: boolean;
  methods: { reset: () => void };
  submit: (data: { text: string }) => Result;
}): (data: { text: string }) => Result | undefined {
  const available = useGoalAvailable(endpoint);
  const handleGoalCommand = useGoalCommand(conversationId);
  return useCallback(
    (data: { text: string }) => {
      if (available && !blocked && index === 0 && handleGoalCommand(data.text)) {
        methods.reset();
        return undefined;
      }
      return submit(data);
    },
    [available, blocked, index, handleGoalCommand, methods, submit],
  );
}

/** The conversation's `/goal` above the composer: the active goal with its
 * relaunches and a Stop button, or the line saying how it ended. */
export default function GoalChip({
  conversationId,
  endpoint,
  isSubmitting,
}: {
  conversationId: string;
  endpoint: string | null | undefined;
  isSubmitting: boolean;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const queryClient = useQueryClient();
  const available = useGoalAvailable(endpoint);
  const { data, refetch } = useConversationGoal(conversationId, available);
  const { data: pendingCondition } = usePendingGoal();
  const clear = useClearConversationGoal(conversationId);
  /** A long condition or reason is cut to one line; a click shows it whole. */
  const [expanded, setExpanded] = useState(false);

  /** The goal is set and judged at the end of a turn. */
  const wasSubmitting = useRef(isSubmitting);
  useEffect(() => {
    if (wasSubmitting.current && !isSubmitting) {
      queryClient.setQueryData(pendingGoalQueryKey, null);
      if (available && hasConversation(conversationId)) {
        void refetch();
      }
    }
    wasSubmitting.current = isSubmitting;
  }, [isSubmitting, available, conversationId, refetch, queryClient]);

  const serverGoal = hasConversation(conversationId) ? data?.goal : undefined;
  const shownByServer =
    serverGoal?.status === 'active' && serverGoal.condition === pendingCondition;
  const goal: TConversationGoal | null | undefined =
    isSubmitting && pendingCondition != null && !shownByServer
      ? {
          conversationId,
          condition: pendingCondition,
          status: 'active',
          startedAt: '',
          relaunches: 0,
          pendingRelaunch: null,
          lastVerdict: null,
        }
      : serverGoal;
  if (!available || goal == null || goal.status === 'cleared') {
    return null;
  }
  const active = goal.status === 'active';
  const reason = goal.lastVerdict?.reason;
  const fullText = expanded ? 'whitespace-pre-wrap break-words' : 'truncate';

  return (
    <div
      role="status"
      className="border-border-light text-text-secondary mb-2 flex min-w-0 items-center gap-2 rounded-2xl border px-3 py-1.5 text-sm"
    >
      <Target className="h-4 w-4 shrink-0" aria-hidden="true" />
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex min-w-0 flex-1 flex-col text-left"
      >
        <div className="flex min-w-0 items-start gap-1.5">
          <span className="text-text-primary shrink-0 font-medium">
            {active ? localize('com_ui_goal_active') : localize(STATUS_KEYS[goal.status])}
          </span>
          <span className={fullText} title={goal.condition}>
            {goal.condition}
          </span>
          {goal.maxRelaunches != null && (
            <span className="shrink-0">
              {localize('com_ui_goal_relaunches', {
                0: goal.relaunches,
                1: goal.maxRelaunches,
              })}
            </span>
          )}
        </div>
        {reason != null && reason !== '' && (
          <span className={`${fullText} text-xs`} title={reason}>
            {reason}
          </span>
        )}
      </button>
      <button
        type="button"
        className="hover:bg-surface-hover hover:text-text-primary shrink-0 rounded-full px-2.5 py-1 text-sm font-medium"
        disabled={clear.isLoading}
        onClick={() =>
          clear.mutate(undefined, {
            onError: () =>
              showToast({ status: 'error', message: localize('com_ui_goal_command_failed') }),
          })
        }
      >
        {active ? localize('com_ui_goal_stop') : localize('com_ui_goal_dismiss')}
      </button>
    </div>
  );
}
