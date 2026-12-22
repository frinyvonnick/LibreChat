import {
  RUN_FILE_READ_DEFAULT_MAX_BYTES,
  RUN_FILE_READ_DEFAULT_MAX_CELLS,
  RUN_FILE_READ_DEFAULT_MAX_LINES,
  RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
} from 'librechat-data-provider';
import type { SubagentExecutionContext } from '@librechat/agents';
import type { RunFileSession } from './session';
import {
  createReadRunFileTool,
  runFileReadLimitsOf,
  READ_RUN_FILE_TOOL,
  SHEET_NAME_MAX_CHARS,
} from './read-tool';

/** Feature read-run-file: the tool the model calls, bound to the run's file session. */
describe('read_run_file tool', () => {
  const answer = {
    notice: 'untrusted',
    file_id: 'durable-file',
    filename: 'results.csv',
    kind: 'text' as const,
    start_line: 1,
    lines: [{ line: 1, text: 'total,30' }],
    truncated: false,
  };
  const identity = { rootRunId: 'root-run', depth: 1 } as SubagentExecutionContext;

  function session(): Pick<RunFileSession, 'read'> & { read: jest.Mock } {
    return { read: jest.fn(async () => answer) };
  }

  it('reads through the session as the calling agent, with its execution context', async () => {
    const runFiles = session();
    const signal = new AbortController().signal;
    const readTool = createReadRunFileTool(runFiles, 'worker', new AbortController().signal);
    expect(readTool.name).toBe(READ_RUN_FILE_TOOL);
    const result = await readTool.invoke(
      { file_id: 'durable-file', start_line: 1 },
      { metadata: { executionContext: identity }, signal },
    );
    expect(runFiles.read).toHaveBeenCalledWith(
      'worker',
      identity,
      { file_id: 'durable-file', start_line: 1 },
      signal,
    );
    expect(JSON.parse(result as string).lines).toEqual([{ line: 1, text: 'total,30' }]);
  });

  it('falls back to the run signal when the call has none', async () => {
    const runFiles = session();
    const runSignal = new AbortController().signal;
    await createReadRunFileTool(runFiles, 'parent', runSignal).invoke({ file_id: 'file' });
    expect(runFiles.read).toHaveBeenCalledWith('parent', undefined, { file_id: 'file' }, runSignal);
  });

  it('names the sheet-name cap in its refusal', async () => {
    const runFiles = session();
    await expect(
      createReadRunFileTool(runFiles, 'parent', new AbortController().signal).invoke({
        file_id: 'file',
        sheet: 'x'.repeat(SHEET_NAME_MAX_CHARS + 1),
      }),
    ).rejects.toThrow(`A sheet name has at most ${SHEET_NAME_MAX_CHARS} characters.`);
    expect(SHEET_NAME_MAX_CHARS).toBe(31);
  });

  it.each([
    ['a range outside A1 notation', { file_id: 'file', range: 'B' }],
    ['a start line below 1', { file_id: 'file', start_line: 0 }],
    ['an unknown field', { file_id: 'file', path: '/etc/passwd' }],
    ['an empty file id', { file_id: '' }],
    ['a sheet name longer than Excel allows', { file_id: 'file', sheet: 'x'.repeat(32) }],
  ])('refuses %s before reading', async (_name, input) => {
    const runFiles = session();
    await expect(
      createReadRunFileTool(runFiles, 'parent', new AbortController().signal).invoke(input),
    ).rejects.toThrow();
    expect(runFiles.read).not.toHaveBeenCalled();
  });
});

/** Feature read-run-file: the caps come from `snotra.runFiles.readLimits` of librechat.yaml. */
describe('read_run_file caps', () => {
  it('takes the configured caps and the named defaults for the rest', () => {
    const limits = runFileReadLimitsOf({
      config: { snotra: { runFiles: { readLimits: { maxLines: 50 } } } },
    });
    expect(limits).toEqual({
      maxBytes: RUN_FILE_READ_DEFAULT_MAX_BYTES,
      maxCells: RUN_FILE_READ_DEFAULT_MAX_CELLS,
      maxLines: 50,
      maxOutputChars: RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
    });
  });

  it('takes the named defaults when librechat.yaml has no snotra key', () => {
    expect(runFileReadLimitsOf(undefined).maxLines).toBe(RUN_FILE_READ_DEFAULT_MAX_LINES);
    expect(runFileReadLimitsOf({ config: {} }).maxLines).toBe(RUN_FILE_READ_DEFAULT_MAX_LINES);
  });
});
