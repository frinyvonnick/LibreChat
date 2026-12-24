/**
 * @jest-environment jsdom
 */
/**
 * Fork (snotra): a reply cut by a server update is resumed by the next instance, at the earliest
 * once the old one has stopped. The open tab must still be watching the conversation then, while
 * the active-job list alone would stop listening 30 s after the cut.
 */
import { createStore, Provider } from 'jotai';
import { act, renderHook } from '@testing-library/react';
import type { TMessage, TSubmission } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import type { TerminalContext, StreamStatusResponse } from '../../core/resumable';
import type { StreamHost } from '../../react/stream/host';
import type { ChatHost } from '../../react/chat/host';
import {
  SHUTDOWN_RESUME_WATCH_MS,
  isShutdownResumeWatched,
  getShutdownResumeWatchEnd,
} from '../resumeWatch';
import {
  ACTIVE_JOBS_SUCCESSOR_GRACE_MS,
  useOwedSuccessor,
} from '../../react/stream/resume/successor';
import { ResumableRun, ResumableSubscription, handleTransportFailure } from '../../core/resumable';
import { createHost, createScheduler } from '../../core/__fixtures__/resumable';
import { StreamHostProvider } from '../../react/stream/host';
import { ChatHostProvider } from '../../react/chat/host';

const SHUTDOWN_ERROR = 'Server is shutting down';
/** The resume may become claimable 75 s after the cut: the forced exit plus a margin. */
const AFTER_EARLIEST_RESUME_MS = 80_000;

function cutStream(conversationId: string) {
  const submission = {
    userMessage: { messageId: 'u-1', conversationId, isCreatedByUser: true } as TMessage,
    initialResponse: { messageId: 'u-1_', conversationId } as TMessage,
    conversation: { conversationId },
  } as TSubmission;
  const fetchStatus = jest.fn<Promise<StreamStatusResponse>, [string]>();
  fetchStatus.mockResolvedValue({ active: false, generationProtocolVersion: 2 });
  const host = createHost(fetchStatus);
  const run = new ResumableRun(createScheduler().scheduler);
  run.submission = submission;
  const sub = new ResumableSubscription(run, host, {
    streamId: conversationId,
    submission,
    isResume: false,
    generationCreatedAt: 2000,
    generationProtocolVersion: 2,
  });
  sub.claim();
  const ctx: TerminalContext = { sub, host, applyPendingAction: jest.fn() };
  return handleTransportFailure(ctx, {
    data: { error: SHUTDOWN_ERROR, generationProtocolVersion: 2 },
  });
}

function renderPane(conversationId: string) {
  const useActiveJobs = jest.fn(() => ({ data: { activeJobIds: [] }, dataUpdatedAt: 0 }));
  const streamHost = {
    useQueuedTurnReceipts: () => ({ data: undefined, dataUpdatedAt: 0 }),
    useActiveJobs,
    extendActiveJobsGrace: () => undefined,
  } as unknown as StreamHost;
  const chatHost = {
    useMessageCache: () => ({ invalidateMessages: jest.fn(), readQueuedTurns: () => undefined }),
  } as unknown as ChatHost;
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <ChatHostProvider host={chatHost}>
        <StreamHostProvider host={streamHost}>{children}</StreamHostProvider>
      </ChatHostProvider>
    </Provider>
  );
  const view = renderHook(
    () =>
      useOwedSuccessor({
        conversationId,
        resumableEnabled: true,
        attachedGenerationCreatedAt: null,
        hasLiveSubmissionForThisConvo: false,
      }),
    { wrapper },
  );
  return { ...view, useActiveJobs };
}

describe('watching for the resume of a reply cut by a server update', () => {
  afterEach(() => jest.useRealTimers());

  it('opens a watch for the conversation when the stream is cut by the shutdown', async () => {
    jest.useFakeTimers({ now: 1_000_000 });

    await cutStream('cut-convo');

    expect(isShutdownResumeWatched('cut-convo')).toBe(true);
    expect(isShutdownResumeWatched('other-convo')).toBe(false);
    jest.setSystemTime(1_000_000 + SHUTDOWN_RESUME_WATCH_MS);
    expect(isShutdownResumeWatched('cut-convo')).toBe(false);
    /** An ended watch is forgotten, not kept for the life of the tab. */
    expect(getShutdownResumeWatchEnd('cut-convo')).toBeUndefined();
  });

  it('opens no watch for any other served error', async () => {
    const conversationId = 'quota-convo';
    const fetchStatus = jest.fn<Promise<StreamStatusResponse>, [string]>();
    fetchStatus.mockResolvedValue({ active: false, generationProtocolVersion: 2 });
    const submission = {
      userMessage: { messageId: 'u-1', conversationId, isCreatedByUser: true } as TMessage,
      conversation: { conversationId },
    } as TSubmission;
    const host = createHost(fetchStatus);
    const run = new ResumableRun(createScheduler().scheduler);
    run.submission = submission;
    const sub = new ResumableSubscription(run, host, {
      streamId: conversationId,
      submission,
      isResume: false,
      generationProtocolVersion: 2,
    });
    sub.claim();

    await handleTransportFailure(
      { sub, host, applyPendingAction: jest.fn() },
      { data: { message: 'quota exceeded', generationProtocolVersion: 2 } },
    );

    expect(isShutdownResumeWatched(conversationId)).toBe(false);
  });

  it('keeps asking the server for active generations beyond 75 s, then stops at the end of the watch', async () => {
    jest.useFakeTimers({ now: 2_000_000 });
    expect(SHUTDOWN_RESUME_WATCH_MS).toBeGreaterThan(AFTER_EARLIEST_RESUME_MS);
    expect(ACTIVE_JOBS_SUCCESSOR_GRACE_MS).toBeLessThan(AFTER_EARLIEST_RESUME_MS);
    await cutStream('watched-convo');
    const { result, useActiveJobs } = renderPane('watched-convo');

    act(() => {
      jest.advanceTimersByTime(AFTER_EARLIEST_RESUME_MS);
    });

    expect(result.current.runsExpected).toBe(true);
    expect(useActiveJobs).toHaveBeenLastCalledWith(true, true);

    act(() => {
      jest.advanceTimersByTime(SHUTDOWN_RESUME_WATCH_MS - AFTER_EARLIEST_RESUME_MS);
    });

    expect(result.current.runsExpected).toBe(false);
    expect(useActiveJobs).toHaveBeenLastCalledWith(true, false);
  });
});
