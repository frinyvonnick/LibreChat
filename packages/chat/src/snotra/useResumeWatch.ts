import { useEffect, useReducer, useSyncExternalStore } from 'react';
import {
  isShutdownResumeWatched,
  getShutdownResumeWatchEnd,
  subscribeShutdownResumeWatch,
} from './resumeWatch';

/**
 * Fork (snotra): whether the pane should still expect the resume of a conversation a server
 * update cut. Re-renders when the watch opens and once more when it ends.
 */
export function useShutdownResumeWatched(conversationId: string): boolean {
  const endsAt = useSyncExternalStore(subscribeShutdownResumeWatch, () =>
    getShutdownResumeWatchEnd(conversationId),
  );
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (endsAt == null) {
      return;
    }
    const remaining = endsAt - Date.now();
    if (remaining <= 0) {
      return;
    }
    const timer = setTimeout(rerender, remaining);
    return () => clearTimeout(timer);
  }, [endsAt]);
  return isShutdownResumeWatched(conversationId);
}
