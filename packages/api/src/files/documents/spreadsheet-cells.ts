import path from 'node:path';
import type { SpreadsheetParsing } from 'librechat-data-provider';
import type { WorkbookCellRequest, WorkbookCells } from './workbook-cells';
import { createSpreadsheetParser } from './spreadsheet';

/**
 * Fork (snotra), feature read-run-file: the cells of a range, read in the spreadsheet worker
 * process with upstream's admission, deadline, heap and output caps.
 */
export function createSpreadsheetCellReader(
  workerPath: string,
): (
  filePath: string,
  request: WorkbookCellRequest,
  configured?: Partial<SpreadsheetParsing>,
) => Promise<WorkbookCells> {
  const parse = createSpreadsheetParser(workerPath);
  return async (filePath, request, configured) =>
    JSON.parse(await parse(filePath, configured, [JSON.stringify(request)])) as WorkbookCells;
}

let cellReader: ReturnType<typeof createSpreadsheetCellReader> | undefined;

/** `read_run_file` on a spreadsheet. */
export function spreadsheetToCells(
  filePath: string,
  request: WorkbookCellRequest,
  configured?: Partial<SpreadsheetParsing>,
): Promise<WorkbookCells> {
  cellReader ??= createSpreadsheetCellReader(
    path.join(
      path.dirname(require.resolve('@librechat/api')),
      'files/documents/spreadsheet-worker.cjs',
    ),
  );
  return cellReader(filePath, request, configured);
}
