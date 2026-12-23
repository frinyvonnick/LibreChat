import type { ApprovalLifecycleCallbacks } from './ApprovalLifecycle';

/**
 * Fork (snotra): the generations this process paused on an approval card, pinned to their
 * creation epoch. A pause releases the job from `ownedJobs`, so the shutdown grace does not
 * wait for a click; this map keeps the trace a shutdown resume needs (see ownedActiveJobs.ts).
 */
export class PausedJobs {
  private readonly jobs = new Map<string, number>();

  entries(): Array<[string, number]> {
    return [...this.jobs];
  }

  forget(streamId: string, createdAt: number): void {
    if (this.jobs.get(streamId) === createdAt) {
      this.jobs.delete(streamId);
    }
  }

  clear(): void {
    this.jobs.clear();
  }

  /** Wraps the approval callbacks: a pause is noted, a resume or an expiry forgets it. A resume
   *  hands on its fence and the work of the wrapped callback. */
  track(callbacks: ApprovalLifecycleCallbacks): ApprovalLifecycleCallbacks {
    return {
      ...callbacks,
      onPaused: (streamId, createdAt) => {
        callbacks.onPaused?.(streamId, createdAt);
        this.jobs.set(streamId, createdAt);
      },
      onResumed: (streamId, createdAt, fenced) => {
        this.forget(streamId, createdAt);
        return callbacks.onResumed?.(streamId, createdAt, fenced);
      },
      onExpired: (streamId, createdAt) => {
        this.forget(streamId, createdAt);
        callbacks.onExpired?.(streamId, createdAt);
      },
    };
  }
}
