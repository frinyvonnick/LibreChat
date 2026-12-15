import path from 'node:path';
import { fork } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { spreadsheetParsingSchema } from 'librechat-data-provider';
import type { SpreadsheetParsing } from 'librechat-data-provider';
import type { ChildProcess } from 'node:child_process';
import type { WorkbookCellRequest, WorkbookCells } from './workbook';
import type { SpreadsheetReply } from './spreadsheet-worker';
import { SPREADSHEET_LIMITS, SpreadsheetLimitError } from './workbook';
import { SpreadsheetBusyError } from '../upload/errors';

type SpreadsheetSuccess = Extract<SpreadsheetReply, { ok: true }>;

/** Fork (snotra) P3: the cell request was refused (unknown sheet, bad range), by name. */
export class SpreadsheetRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpreadsheetRequestError';
  }
}

/**
 * One worker process per job, with the configured admission and deadline. No queue or
 * in-process fallback: a read shares neither the API heap nor its event loop.
 */
function createSpreadsheetWorkerRunner(
  workerPath: string,
): (args: string[], configured?: Partial<SpreadsheetParsing>) => Promise<SpreadsheetSuccess> {
  let active = 0;
  return async (args, configured): Promise<SpreadsheetSuccess> => {
    const parsed = spreadsheetParsingSchema.safeParse(configured ?? {});
    if (!parsed.success) throw new Error('Spreadsheet processing configuration is invalid.');
    const limits = parsed.data;
    if (active >= limits.maxConcurrent) {
      throw new SpreadsheetBusyError();
    }
    active++;
    try {
      const deadline = performance.now() + limits.timeoutMs;
      let worker: ChildProcess;
      try {
        worker = fork(workerPath, args, {
          // Worker-thread resourceLimits are overridden by the parent's V8 flags.
          execArgv: [
            `--max-old-space-size=${SPREADSHEET_LIMITS.heapMb}`,
            '--max-semi-space-size=8',
            '--stack-size=1024',
          ],
          env: { ...process.env, NODE_OPTIONS: '' },
          serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
      } catch {
        throw new Error('Spreadsheet processing failed.');
      }
      return await new Promise<SpreadsheetSuccess>((resolve, reject) => {
        let settled = false;
        const closed = new Promise<void>((done) => worker.once('close', () => done()));
        const finish = async (error?: Error, reply?: SpreadsheetSuccess): Promise<void> => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          // Kill even synchronous parser stalls. Hold admission until the process is reaped.
          worker.kill('SIGKILL');
          await closed;
          if (error || !reply) reject(error ?? new Error('Spreadsheet processing failed.'));
          else resolve(reply);
        };
        const failed = (): void => {
          void finish(new Error('Spreadsheet processing failed.'));
        };
        const timer = setTimeout(
          () => {
            void finish(new SpreadsheetLimitError());
          },
          Math.max(0, deadline - performance.now()),
        );
        worker.on('error', failed);
        worker.once('close', failed);
        worker.once('message', (reply: SpreadsheetReply) => {
          if (performance.now() >= deadline) {
            void finish(new SpreadsheetLimitError());
          } else if (!reply.ok) {
            if (reply.limited) void finish(new SpreadsheetLimitError());
            else if (typeof reply.message === 'string')
              void finish(new SpreadsheetRequestError(reply.message));
            else void finish(new Error('Spreadsheet processing failed.'));
          } else {
            void finish(undefined, reply);
          }
        });
      });
    } finally {
      active--;
    }
  };
}

function exceedsOutput(text: string): boolean {
  return (
    text.length > SPREADSHEET_LIMITS.outputBytes ||
    Buffer.byteLength(text, 'utf8') > SPREADSHEET_LIMITS.outputBytes
  );
}

export function createSpreadsheetParser(
  workerPath: string,
): (filePath: string, configured?: Partial<SpreadsheetParsing>) => Promise<string> {
  const run = createSpreadsheetWorkerRunner(workerPath);
  return async (filePath, configured): Promise<string> => {
    const reply = await run([filePath], configured);
    if (!('text' in reply) || typeof reply.text !== 'string' || exceedsOutput(reply.text)) {
      throw new SpreadsheetLimitError();
    }
    return reply.text;
  };
}

/** Fork (snotra) P3: the cells of a range, with their formulas, read in the worker process. */
export function createSpreadsheetCellReader(
  workerPath: string,
): (
  filePath: string,
  request: WorkbookCellRequest,
  configured?: Partial<SpreadsheetParsing>,
) => Promise<WorkbookCells> {
  const run = createSpreadsheetWorkerRunner(workerPath);
  return async (filePath, request, configured): Promise<WorkbookCells> => {
    const reply = await run([filePath, JSON.stringify(request)], configured);
    if (!('cells' in reply) || exceedsOutput(JSON.stringify(reply.cells))) {
      throw new SpreadsheetLimitError();
    }
    return reply.cells;
  };
}

function spreadsheetWorkerPath(): string {
  return path.join(
    path.dirname(require.resolve('@librechat/api')),
    'files/documents/spreadsheet-worker.cjs',
  );
}

let parser: ReturnType<typeof createSpreadsheetParser> | undefined;
let cellReader: ReturnType<typeof createSpreadsheetCellReader> | undefined;

export function spreadsheetToText(
  file: Express.Multer.File,
  configured?: Partial<SpreadsheetParsing>,
): Promise<string> {
  parser ??= createSpreadsheetParser(spreadsheetWorkerPath());
  return parser(file.path, configured);
}

/** Fork (snotra) P3: `read_run_file` on a spreadsheet. */
export function spreadsheetToCells(
  filePath: string,
  request: WorkbookCellRequest,
  configured?: Partial<SpreadsheetParsing>,
): Promise<WorkbookCells> {
  cellReader ??= createSpreadsheetCellReader(spreadsheetWorkerPath());
  return cellReader(filePath, request, configured);
}
