import { AgentCapabilities, FileContext, FileSources } from 'librechat-data-provider';
import type { TFile } from 'librechat-data-provider';
import type { RunFileSessionDeps } from './session';
import { createRunFileSession, RUN_FILE_NOT_FOUND } from './session';

/** Feature read-run-file: `session.read` reads only what the execution may already list. */
describe('run file session, read', () => {
  function stored(file_id: string, user: string, conversationId: string): TFile {
    return {
      file_id,
      filename: `${file_id}.csv`,
      type: 'text/csv',
      user,
      conversationId,
      bytes: 10,
      embedded: false,
      filepath: `/private/${file_id}.csv`,
      object: 'file',
      usage: 0,
      source: FileSources.local,
      context: FileContext.message_attachment,
    };
  }

  function setup(
    readContent?: RunFileSessionDeps['readContent'],
    audit?: RunFileSessionDeps['audit'],
  ) {
    const inputs = [
      stored('own-input', 'user', 'conversation'),
      stored('other-user-file', 'other-user', 'conversation'),
    ];
    const session = createRunFileSession({
      capabilities: [AgentCapabilities.subagents],
      userId: 'user',
      createdAt: Date.now(),
      policy: {
        enabled: true,
        allowSiblingSharing: false,
        maxFiles: 20,
        maxPrivateBytes: 268_435_456,
        ttlMs: 60_000,
      },
      snapshots: {
        capture: jest.fn(),
        discard: jest.fn(async () => undefined),
        close: jest.fn(async () => undefined),
      },
      getInputs: () => inputs,
      inputFileIds: new Set(inputs.map((file) => file.file_id)),
      getAgent: (id) => ({
        id,
        subagents:
          id === 'parent' ? { enabled: true, allowSelf: false, shareFiles: true } : undefined,
      }),
      listPublications: async () => [
        stored('other-conversation-file', 'user', 'another-conversation'),
      ],
      publish: jest.fn(),
      prepareAgent: jest.fn(async () => undefined),
      validateMessages: jest.fn(),
      encodeMessages: async () => [],
      emit: jest.fn(async () => undefined),
      readContent,
      audit,
    } as RunFileSessionDeps);
    session.activate('run', 'conversation', ['parent']);
    return session;
  }

  it('reads a file of the run and gives one answer to an unknown and a foreign file', async () => {
    const readContent = jest.fn(async (file: TFile) => ({
      notice: 'untrusted',
      file_id: file.file_id,
      filename: file.filename,
      kind: 'text' as const,
      start_line: 1,
      lines: [{ line: 1, text: 'total,30' }],
      truncated: false,
    }));
    const session = setup(readContent);
    const signal = new AbortController().signal;
    try {
      await expect(
        session.read!('parent', undefined, { file_id: 'own-input' }, signal),
      ).resolves.toMatchObject({ file_id: 'own-input', lines: [{ line: 1, text: 'total,30' }] });
      const refusals = await Promise.all(
        ['unknown-file', 'other-user-file', 'other-conversation-file'].map((file_id) =>
          session.read!('parent', undefined, { file_id }, signal).then(
            () => 'read',
            (error: Error) => error.message,
          ),
        ),
      );
      expect(refusals).toEqual([RUN_FILE_NOT_FOUND, RUN_FILE_NOT_FOUND, RUN_FILE_NOT_FOUND]);
      expect(RUN_FILE_NOT_FOUND).toBe('File not found.');
      expect(readContent).toHaveBeenCalledTimes(1);
    } finally {
      await session.close();
    }
  });

  it('records each read in the audit, and no refused one', async () => {
    const audit = jest.fn();
    const session = setup(
      async (file: TFile) => ({
        notice: 'untrusted',
        file_id: file.file_id,
        filename: file.filename,
        kind: 'text' as const,
        start_line: 1,
        lines: [],
        truncated: false,
      }),
      audit,
    );
    const signal = new AbortController().signal;
    try {
      await session.read!('parent', undefined, { file_id: 'own-input' }, signal);
      await session.read!('parent', undefined, { file_id: 'unknown-file' }, signal).catch(
        () => undefined,
      );
      const reads = audit.mock.calls.filter(([event]) => event.action === 'read');
      expect(reads).toEqual([
        [
          expect.objectContaining({
            action: 'read',
            agentId: 'parent',
            fileIds: ['own-input'],
            scope: expect.objectContaining({ runId: 'run', conversationId: 'conversation' }),
          }),
        ],
      ]);
    } finally {
      await session.close();
    }
  });

  it('says reading is unavailable when the host gives no reader', async () => {
    const session = setup();
    try {
      await expect(
        session.read!('parent', undefined, { file_id: 'own-input' }, new AbortController().signal),
      ).rejects.toThrow('not available');
    } finally {
      await session.close();
    }
  });
});
