import type { WorkBook, CellObject, NumberFormat, utils } from 'xlsx';

// Fixed security ceilings, not throughput tuning: every admitted job must remain bounded.
export const SPREADSHEET_LIMITS: Readonly<{
  inputBytes: number;
  outputBytes: number;
  cells: number;
  sheets: number;
  heapMb: number;
}> = {
  inputBytes: 15 * 1024 * 1024,
  outputBytes: 8 * 1024 * 1024,
  cells: 250_000,
  sheets: 100,
  heapMb: 128,
};

export class SpreadsheetLimitError extends Error {
  readonly code = 'SPREADSHEET_LIMIT';
  readonly userErrorStatusCode = 413;
  constructor() {
    super('Spreadsheet exceeds the safe processing limits.');
    this.name = 'SpreadsheetLimitError';
  }
}

/** Validate total traversal and expanded text before SheetJS allocates CSV rows. */
export function workbookToText(
  workbook: WorkBook,
  sheetUtils: typeof utils,
  formatNumber: (format: NumberFormat, value: number, options: { date1904: boolean }) => string,
): string {
  if (workbook.SheetNames.length > SPREADSHEET_LIMITS.sheets) {
    throw new SpreadsheetLimitError();
  }
  const formatting = { date1904: workbook.Workbook?.WBProps?.date1904 === true };
  let remainingCells: number = SPREADSHEET_LIMITS.cells;
  let remainingBytes: number = SPREADSHEET_LIMITS.outputBytes;
  const reserve = (bytes: number): void => {
    remainingBytes -= bytes;
    if (remainingBytes < 0) throw new SpreadsheetLimitError();
  };

  for (const name of workbook.SheetNames) {
    reserve(Buffer.byteLength(name, 'utf8') + 3);
    const sheet = workbook.Sheets[name];
    if (!sheet?.['!ref']) continue;
    const range = sheetUtils.decode_range(sheet['!ref']);
    const coordinates = [range.s.r, range.s.c, range.e.r, range.e.c];
    if (
      coordinates.some((n) => !Number.isSafeInteger(n) || n < 0) ||
      range.e.r < range.s.r ||
      range.e.c < range.s.c ||
      range.e.r >= 1_048_576 ||
      range.e.c >= 16_384
    ) {
      throw new SpreadsheetLimitError();
    }
    const width = range.e.c - range.s.c + 1;
    const height = range.e.r - range.s.r + 1;
    const cells = width * height;
    remainingCells -= cells;
    if (remainingCells < 0) throw new SpreadsheetLimitError();
    // Includes delimiters and empty rows, which blankrows:false still has to traverse.
    reserve(cells);
    for (let row = range.s.r; row <= range.e.r; row++) {
      for (let col = range.s.c; col <= range.e.c; col++) {
        const cell: CellObject | undefined = sheet[sheetUtils.encode_cell({ r: row, c: col })];
        if (!cell) continue;
        const raw = cell.v == null && cell.f != null && !cell.F ? '=' + cell.f : cell.v;
        // Reject shared-string amplification before formatting or copying each reference.
        if (typeof raw === 'string' && raw.length > remainingBytes) {
          throw new SpreadsheetLimitError();
        }
        let formatted = '';
        if (cell.v != null) {
          // format_cell ignores the workbook epoch; SSF honors it for numeric dates.
          if (
            formatting.date1904 &&
            cell.t === 'n' &&
            typeof cell.v === 'number' &&
            cell.z != null &&
            cell.w === undefined
          ) {
            try {
              cell.w = formatNumber(cell.z, cell.v, formatting);
            } catch {
              // Retain format_cell's fallback for malformed number formats.
            }
          }
          formatted = sheetUtils.format_cell(cell);
          cell.w = formatted;
        } else if (cell.f != null && !cell.F) {
          formatted = '=' + cell.f;
        }
        // CSV can double every quote and add surrounding quotes. UTF-8, not UTF-16.
        reserve(2 * Buffer.byteLength(formatted, 'utf8') + 2);
      }
    }
  }

  return workbook.SheetNames.map(
    (name) => `${name}:\n${sheetUtils.sheet_to_csv(workbook.Sheets[name])}\n`,
  ).join('');
}

/** Fork (snotra) P3: which cells `read_run_file` asks of one sheet. */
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
 * Fork (snotra) P3: the cells of one range, each with its displayed value and its formula. Empty
 * cells are left out; the walk stops at `maxCells` non-empty cells.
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
  const used = sheet['!ref'];
  if (used == null) {
    return { sheet: sheetName, range: requested ?? '', cells: [], truncated: false };
  }
  // Cells outside the used range are empty: the walk never leaves it, whatever was asked.
  const bounds = sheetUtils.decode_range(used);
  const range = sheetUtils.decode_range(requested ?? used);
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
