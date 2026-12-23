import { PausedJobs } from './pausedJobs';

describe('PausedJobs (fork snotra)', () => {
  it('notes a pause and forgets it on resume, passing the fence and the resume work through', async () => {
    const paused = new PausedJobs();
    let resumed: unknown[] = [];
    let finished = false;
    const callbacks = paused.track({
      onResumed: async (...args) => {
        resumed = args;
        await Promise.resolve();
        finished = true;
      },
    });

    callbacks.onPaused?.('stream-1', 7);
    expect(paused.entries()).toEqual([['stream-1', 7]]);

    await callbacks.onResumed?.('stream-1', 7, true);
    expect(resumed).toEqual(['stream-1', 7, true]);
    expect(finished).toBe(true);
    expect(paused.entries()).toEqual([]);
  });
});
