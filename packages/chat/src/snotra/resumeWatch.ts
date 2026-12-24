/**
 * Fork (snotra): the conversations whose stream a server update cut, watched until the next
 * instance may have resumed them (`snotra.shutdownResume`).
 *
 * The resume starts on the server with nothing to announce it to the open tab, and at the
 * earliest once the stopping instance is done; until its forced exit plus a margin when that
 * instance could not release it. The active-job list stops listening 30 s after the cut, so the
 * pane would sit on the cut reply until a reload. While a conversation is watched, the pane
 * expects runs there, which keeps the list and the status reads going.
 *
 * Limits: the watch lives in the tab and is lost on a reload, where the conversation then shows
 * what the server has. It also opens on a subscription the stopping instance refuses, with the
 * same error, though no resume may have been queued: the tab then polls for nothing until the
 * watch ends.
 *
 * Module state rather than an atom: the stream's failure handler, which sees the cut, runs in
 * the core, outside any React store; the active-job grace in the app keeps its clock the same way.
 */

/** The served error the stopping instance sends to the streams it closes
 *  (`SHUTDOWN_SUBSCRIBER_ERROR` of `GenerationJobManager`). */
export const SERVER_SHUTDOWN_STREAM_ERROR = 'Server is shutting down';

/**
 * How long a cut conversation stays watched. The server holds the resume at most 75 s after
 * the cut (its 60 s forced exit plus 15 s), and its next instance may take up to 15 s more to
 * look at the queue: this keeps twice that margin.
 */
export const SHUTDOWN_RESUME_WATCH_MS = 180_000;

const watchEndsAt = new Map<string, number>();
const listeners = new Set<() => void>();

/** Opens the watch of a conversation when its stream was cut by a server shutdown. */
export function noteShutdownCut(error: unknown, conversationId: string | undefined): void {
  if (error !== SERVER_SHUTDOWN_STREAM_ERROR || !conversationId) {
    return;
  }
  watchEndsAt.set(conversationId, Date.now() + SHUTDOWN_RESUME_WATCH_MS);
  for (const listener of listeners) {
    listener();
  }
}

/** When the open watch of a conversation ends; an ended watch is forgotten here. */
export function getShutdownResumeWatchEnd(conversationId: string): number | undefined {
  const endsAt = watchEndsAt.get(conversationId);
  if (endsAt != null && Date.now() >= endsAt) {
    watchEndsAt.delete(conversationId);
    return undefined;
  }
  return endsAt;
}

export function isShutdownResumeWatched(conversationId: string): boolean {
  return getShutdownResumeWatchEnd(conversationId) != null;
}

export function subscribeShutdownResumeWatch(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
