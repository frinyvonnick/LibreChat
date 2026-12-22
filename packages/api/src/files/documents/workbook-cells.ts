import type { WorkBook, CellObject, utils } from 'xlsx';
import { SPREADSHEET_LIMITS, SpreadsheetLimitError } from './workbook';
import { trimSheetRange } from './sheet';

/**
 * Fork (snotra), feature read-run-file: the cells `read_run_file` gives of a spreadsheet. Pure:
 * it runs in the spreadsheet worker process, so the API process never parses the workbook.
 */

/** Which cells `read_run_file` asks of one sheet. */
export interface WorkbookCellRequest {
  /** Sheet name; the first sheet when absent. */
  sheet?: string;
  /** `A1` notation, one cell or a rectangle; the sheet's used range when absent. */
  range?: string;
  /** Cells returned at most; the rest of the range is reported as truncated. */
  maxCells: number;
  /** Characters kept of a value and of a formula; a longer one is cut and the cell marked. */
  maxCellChars: number;
}

export interface WorkbookCell {
  address: string;
  /** The value as the sheet displays it. */
  value: string;
  /** The formula, without its leading `=`, when the cell has one. */
  formula?: string;
  /** Present when the value or the formula was cut. */
  cut?: true;
}

export interface WorkbookCells {
  sheet: string;
  range: string;
  cells: WorkbookCell[];
  truncated: boolean;
}

/** The request names a sheet or a range the workbook cannot answer. */
export class WorkbookRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkbookRequestError';
  }
}

/** The first `max` characters of `text`, by code point, so no surrogate pair is split. */
function cutText(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  return { text: Array.from(text).slice(0, max).join(''), cut: true };
}

const A1_RANGE_PATTERN = /^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$/;

/**
 * The cells of one range, each with its displayed value and its formula. Empty cells are left
 * out; the walk stops at `maxCells` non-empty cells. Nothing is recalculated: a formula without
 * a cached value gives an empty value.
 */
export function workbookToCells(
  workbook: WorkBook,
  sheetUtils: typeof utils,
  request: WorkbookCellRequest,
): WorkbookCells {
  const sheetName = request.sheet ?? workbook.SheetNames[0];
  // An own property only: `__proto__` or `constructor` is not a sheet.
  const sheet =
    sheetName != null && Object.prototype.hasOwnProperty.call(workbook.Sheets, sheetName)
      ? workbook.Sheets[sheetName]
      : undefined;
  if (sheetName == null || sheet == null) {
    throw new WorkbookRequestError(`Sheet not found: ${request.sheet ?? '(none)'}.`);
  }
  const requested = request.range?.toUpperCase();
  if (requested != null && !A1_RANGE_PATTERN.test(requested)) {
    throw new WorkbookRequestError('The range must use A1 notation, such as B14 or A1:D20.');
  }
  // A dimension Excel widened to whole columns shrinks to the cells that hold something.
  trimSheetRange(sheet, sheetUtils);
  const used = sheet['!ref'];
  if (used == null) {
    return { sheet: sheetName, range: requested ?? '', cells: [], truncated: false };
  }
  // Cells outside the used range are empty: the walk never leaves it, whatever was asked.
  const bounds = sheetUtils.decode_range(used);
  const range = sheetUtils.decode_range(requested ?? used);
  // Refused rather than swapped: the model learns the notation instead of a silent guess.
  if (requested != null && (range.e.r < range.s.r || range.e.c < range.s.c)) {
    throw new WorkbookRequestError(
      'The range must go from its top-left cell to its bottom-right cell, such as A1:D20.',
    );
  }
  range.s.r = Math.max(range.s.r, bounds.s.r);
  range.s.c = Math.max(range.s.c, bounds.s.c);
  range.e.r = Math.min(range.e.r, bounds.e.r);
  range.e.c = Math.min(range.e.c, bounds.e.c);
  if (range.e.r < range.s.r || range.e.c < range.s.c) {
    return { sheet: sheetName, range: requested ?? used, cells: [], truncated: false };
  }
  if ((range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > SPREADSHEET_LIMITS.cells) {
    throw new SpreadsheetLimitError();
  }
  const cells: WorkbookCell[] = [];
  let truncated = false;
  for (let row = range.s.r; row <= range.e.r && !truncated; row++) {
    for (let col = range.s.c; col <= range.e.c; col++) {
      const address = sheetUtils.encode_cell({ r: row, c: col });
      const cell: CellObject | undefined = sheet[address];
      if (!cell || (cell.v == null && cell.f == null)) continue;
      if (cells.length >= request.maxCells) {
        truncated = true;
        break;
      }
      // Cut here, in the worker, so the API process never receives a huge cell.
      const value = cutText(
        cell.v != null ? sheetUtils.format_cell(cell) : '',
        request.maxCellChars,
      );
      const formula = cell.f != null ? cutText(cell.f, request.maxCellChars) : null;
      cells.push({
        address,
        value: value.text,
        ...(formula != null ? { formula: formula.text } : {}),
        ...(value.cut || formula?.cut ? { cut: true as const } : {}),
      });
    }
  }
  return { sheet: sheetName, range: requested ?? used, cells, truncated };
}

/**
 * The worker's text for a cell request: the cells as JSON, so the reply keeps upstream's
 * `{ ok, text }` shape and its output-size check.
 */
export function workbookCellsText(
  workbook: WorkBook,
  sheetUtils: typeof utils,
  cellRequest: string,
): string {
  return JSON.stringify(
    workbookToCells(workbook, sheetUtils, JSON.parse(cellRequest) as WorkbookCellRequest),
  );
}
