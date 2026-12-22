import path from 'node:path';
import { tmpdir } from 'node:os';
import { utils, write } from 'xlsx';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createSpreadsheetCellReader } from './spreadsheet-cells';
import { WorkbookRequestError } from './workbook-cells';
import { SpreadsheetLimitError } from './workbook';

/** Feature read-run-file: the cells are read in the spreadsheet worker process, like uploads. */
describe('spreadsheet worker, cell mode', () => {
  let directory: string;
  const reader = () =>
    createSpreadsheetCellReader(
      path.join(
        path.dirname(require.resolve('@librechat/api')),
        'files/documents/spreadsheet-worker.cjs',
      ),
    );
  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'spreadsheet-cells-'));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function book(cells: Record<string, unknown>, ref: string): Promise<string> {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, { '!ref': ref, ...cells }, 'Depenses');
    const filePath = path.join(directory, `${Math.random().toString(36).slice(2)}.xlsx`);
    await writeFile(filePath, write(workbook, { type: 'buffer', bookType: 'xlsx' }));
    return filePath;
  }

  it('reads a formula and its cached value in the worker process', async () => {
    const filePath = await book({ B14: { t: 'n', f: 'SUM(B2:B13)', v: 780 } }, 'A1:B14');
    await expect(
      reader()(filePath, { range: 'B14', maxCells: 10, maxCellChars: 100 }),
    ).resolves.toEqual({
      sheet: 'Depenses',
      range: 'B14',
      cells: [{ address: 'B14', value: '780', formula: 'SUM(B2:B13)' }],
      truncated: false,
    });
  });

  it('cuts a long value in the worker process', async () => {
    const filePath = await book({ A1: { t: 's', v: 'x'.repeat(5000) } }, 'A1');
    const result = await reader()(filePath, { maxCells: 10, maxCellChars: 100 });
    expect(result.cells).toEqual([{ address: 'A1', value: 'x'.repeat(100), cut: true }]);
  });

  it('turns an unknown sheet into a request error with its message', async () => {
    const filePath = await book({ A1: { t: 'n', v: 1 } }, 'A1');
    const read = reader()(filePath, { sheet: 'Absente', maxCells: 10, maxCellChars: 100 });
    await expect(read).rejects.toBeInstanceOf(WorkbookRequestError);
    await expect(read).rejects.toThrow('Sheet not found: Absente.');
  });

  it('turns a range past the traversal cap into a limit error', async () => {
    const filePath = await book({ A1: { t: 'n', v: 1 }, Z20000: { t: 'n', v: 2 } }, 'A1:Z20000');
    await expect(reader()(filePath, { maxCells: 10, maxCellChars: 100 })).rejects.toBeInstanceOf(
      SpreadsheetLimitError,
    );
  });
});
