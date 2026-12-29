/**
 * Fork (snotra): the lines a shutdown resume writes must be readable in prod, and carry no
 * identity. The delivery runs inside the trigger engine's protected scope, whose logs keep only
 * a fixed "details withheld" message, and inside the person's request context, which every
 * transport would add to the line (`userId`, `tenantId`, `requestId`). These lines leave both,
 * and carry their codes and counts in the message itself, so the plain console prints them.
 */
import { Writable } from 'stream';
import {
  logger,
  baseLogFormat,
  tenantStorage,
  withProtectedTelemetryScope,
} from '@librechat/data-schemas';
import type { ShutdownResumeLogLine } from './log';
import { logShutdownResume } from './log';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const winston = require(
  require.resolve('winston', { paths: [require.resolve('@librechat/data-schemas')] }),
);

const IDENTITY = ['USER-42', 'TENANT-7', 'IDEMPOTENCY-KEY'];

/** Writes the line inside a person's request and the trigger engine's protected scope, and
 *  returns what each real transport format of the logger would print. */
async function written(line: ShutdownResumeLogLine): Promise<string[]> {
  const out: string[] = [];
  const formats = [
    ...logger.transports.map((transport: { format?: unknown }) => transport.format),
    winston.format.combine(baseLogFormat, winston.format.json()),
  ].filter((format) => format != null);
  const captures = formats.map(
    (format) =>
      new winston.transports.Stream({
        level: 'info',
        format,
        stream: new Writable({
          write(chunk: Buffer, _encoding: string, done: () => void) {
            out.push(chunk.toString());
            done();
          },
        }),
      }),
  );
  captures.forEach((capture) => logger.add(capture));
  try {
    withProtectedTelemetryScope({ operationalLogs: 'trigger' }, () =>
      tenantStorage.run(
        { userId: IDENTITY[0], tenantId: IDENTITY[1], requestId: IDENTITY[2] },
        () => logShutdownResume(line),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    captures.forEach((capture) => logger.remove(capture));
  }
  return out;
}

const expectNoIdentity = (lines: string[]) => {
  for (const line of lines) {
    for (const value of IDENTITY) {
      expect(line).not.toContain(value);
    }
    expect(line).not.toContain('details withheld');
  }
};

describe('the shutdown resume log lines, as the real transports write them', () => {
  it('writes the drop reason as a fixed code, without the identity of the person', async () => {
    const lines = await written({ event: 'dropped', reason: 'REPLY_FINISHED' });

    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line).toContain('[shutdown-resume] dropped reason=REPLY_FINISHED');
    }
    expectNoIdentity(lines);
  });

  it('writes the count of resumes queued at the shutdown', async () => {
    const deposited = await written({ event: 'deposited', queued: 2, skipped: 1, failed: 0 });

    for (const line of deposited) {
      expect(line).toContain('[shutdown-resume] deposited queued=2 skipped=1 failed=0');
    }
    expectNoIdentity(deposited);
  });

  it('names the conversation in the two events of a cut and its resume, as text and as a field', async () => {
    const cut = await written({ event: 'conversation-cut', conversationId: 'conversation-1' });
    const resumed = await written({
      event: 'conversation-resumed',
      conversationId: 'conversation-1',
    });

    expect(cut.length).toBeGreaterThanOrEqual(2);
    for (const line of cut) {
      expect(line).toContain('[shutdown-resume] conversation-cut conversationId=conversation-1');
    }
    for (const line of resumed) {
      expect(line).toContain(
        '[shutdown-resume] conversation-resumed conversationId=conversation-1',
      );
    }
    /** The JSON line, which the OTLP transport also writes, carries it as its own field, so the
     *  log sink finds the cut and the resume of a turn by its conversation id. */
    expect(cut.some((line) => line.includes('"conversationId":"conversation-1"'))).toBe(true);
    expect(resumed.some((line) => line.includes('"conversationId":"conversation-1"'))).toBe(true);
    expectNoIdentity([...cut, ...resumed]);
  });

  it('keeps nothing but the known fields, whatever the caller passes', async () => {
    const lines = await written({
      event: 'dropped',
      reason: 'CUT_TOO_OLD',
      conversationId: 'conversation-1',
      text: 'a message of the person',
    } as never);

    for (const line of lines) {
      expect(line).toContain('[shutdown-resume] dropped reason=CUT_TOO_OLD');
      expect(line).not.toContain('conversation-1');
      expect(line).not.toContain('a message of the person');
    }
  });
});
