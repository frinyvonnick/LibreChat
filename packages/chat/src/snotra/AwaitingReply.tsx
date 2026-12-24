import { useAtomValue } from 'jotai';
import { useLocalize } from '@librechat/client';
import { Constants } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import { pendingApprovalActionFamily } from '../react/approval';
import { askSubmitStatusAtom } from '../react/parts/ask';
import Elapsed from '../components/messages/Elapsed';

/**
 * Fork (snotra): whether the conversation's run waits on the person, a question or a card the
 * server paused on (it keeps the pause for a day). An answered question stays the pending action
 * until the resumed run ends, so it counts as waiting only until its answer is sent; an approved
 * card leaves the pending action as soon as its decision is sent. Both are known only to the tab
 * that answered: another tab on the same conversation keeps "waiting" until the resumed run ends.
 */
function useAwaitsPerson(conversationId: string | null | undefined): boolean {
  const pending = useAtomValue(pendingApprovalActionFamily(conversationId ?? Constants.NEW_CONVO));
  const askStatus = useAtomValue(askSubmitStatusAtom);
  return pending != null && askStatus[pending.actionId] !== 'submitted';
}

/**
 * The footer slot under the latest reply while its turn runs: the elapsed time, or, while the
 * run waits on the person, a plain "waiting for your reply". A paused turn still counts as
 * running in the pane, and a timer that counts through the pause reads as a stuck generation.
 */
export default function ElapsedOrAwaitingReply({
  index,
  conversationId,
}: {
  index: number;
  conversationId?: string | null;
}): ReactNode {
  const localize = useLocalize();
  const awaitsPerson = useAwaitsPerson(conversationId);
  if (!awaitsPerson) {
    return <Elapsed index={index} />;
  }
  return (
    <span className="text-text-secondary flex items-center ps-1.5">
      {localize('com_ui_awaiting_reply')}
    </span>
  );
}
