/**
 * Fork (snotra): where a turn's context (`metadata.dynamicContext`, `snotra/promptCache.ts`) is
 * stored, and where it must never go.
 */
import { logger } from '@librechat/data-schemas';
import type { FinalEvent } from '~/types/events';
import { GenerationJobManager } from '~/stream/GenerationJobManager';
import { projectTerminalEvent } from '~/stream/terminalProjection';
import { buildAbortedResponseMetadata } from '~/agents/usage';
import { sanitizeMessageForTransmit } from '~/utils/message';
import { sanitizeJobMetadata } from '~/stream/metadata';
import { readPausedTurnContext } from './promptCache';

const CONTEXT = '<system_context>\nMemories: lives in Nantes.\n</system_context>';

describe("a turn's stored context", () => {
  it('stays out of the stream sent to the browser', () => {
    const message = Object.freeze({
      messageId: 'response',
      metadata: Object.freeze({ dynamicContext: CONTEXT, remaining: 'visible' }),
    });
    const event: FinalEvent = { final: true, responseMessage: message, runMessages: [message] };

    const projected = projectTerminalEvent(event);

    expect(projected.responseMessage?.metadata).toEqual({ remaining: 'visible' });
    expect(projected.runMessages?.[0]?.metadata).toEqual({ remaining: 'visible' });
    expect(message.metadata).toHaveProperty('dynamicContext', CONTEXT);
  });

  it('stays out of a message sent to the browser, without changing the stored one', () => {
    const metadata = { dynamicContext: CONTEXT, remaining: 'visible' };

    const sanitized = sanitizeMessageForTransmit({ messageId: 'response', metadata } as never);

    expect((sanitized as { metadata?: unknown }).metadata).toEqual({ remaining: 'visible' });
    expect(metadata.dynamicContext).toBe(CONTEXT);
  });

  it('is kept on the job and stored with a stopped response', () => {
    expect(sanitizeJobMetadata({ dynamicContext: CONTEXT })).toEqual({ dynamicContext: CONTEXT });
    expect(buildAbortedResponseMetadata({ dynamicContext: CONTEXT })).toEqual({
      dynamicContext: CONTEXT,
    });
  });
});

describe('the paused turn context read on resume', () => {
  it('says at warn that the job could not be read, and lets the turn go on without it', async () => {
    const store = GenerationJobManager.getJobStore();
    const getJob = jest.spyOn(store, 'getJob').mockRejectedValueOnce(new Error('store down'));
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);

    await expect(readPausedTurnContext('stream-1')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stream-1'), expect.any(Object));
    getJob.mockRestore();
    warn.mockRestore();
  });
});
