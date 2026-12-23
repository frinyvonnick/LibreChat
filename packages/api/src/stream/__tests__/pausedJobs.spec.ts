/**
 * Fork (snotra): the cards this process paused stay noted, with their epoch and action, until
 * this process sees them resumed, expired or ended.
 */
import { PausedJobs } from '../pausedJobs';

describe('the cards this process paused', () => {
  it('notes a card on pause and forgets it on resume or expiry', () => {
    const pausedJobs = new PausedJobs();
    const owned: string[] = [];
    const callbacks = pausedJobs.track({
      onPaused: (streamId) => owned.push(`released ${streamId}`),
      onResumed: (streamId) => {
        owned.push(`acquired ${streamId}`);
      },
      onExpired: (streamId) => owned.push(`expired ${streamId}`),
    });

    callbacks.onPaused?.('stream-a', 1, 'action-a');
    callbacks.onPaused?.('stream-b', 2, 'action-b');
    expect(pausedJobs.entries()).toEqual([
      ['stream-a', 1, 'action-a'],
      ['stream-b', 2, 'action-b'],
    ]);

    callbacks.onResumed?.('stream-a', 1);
    callbacks.onExpired?.('stream-b', 2);

    expect(pausedJobs.entries()).toEqual([]);
    expect(owned).toEqual([
      'released stream-a',
      'released stream-b',
      'acquired stream-a',
      'expired stream-b',
    ]);
  });

  it('keeps a card when an older epoch of the same stream ends', () => {
    const pausedJobs = new PausedJobs();
    pausedJobs.track({}).onPaused?.('stream-a', 2, 'action-new');

    pausedJobs.forget('stream-a', 1);

    expect(pausedJobs.entries()).toEqual([['stream-a', 2, 'action-new']]);
    pausedJobs.clear();
    expect(pausedJobs.entries()).toEqual([]);
  });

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

    callbacks.onPaused?.('stream-1', 7, 'action-1');
    expect(paused.entries()).toEqual([['stream-1', 7, 'action-1']]);

    await callbacks.onResumed?.('stream-1', 7, true);
    expect(resumed).toEqual(['stream-1', 7, true]);
    expect(finished).toBe(true);
    expect(paused.entries()).toEqual([]);
  });
});
