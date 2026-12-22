import { utils } from 'xlsx';
import type { WorkBook, WorkSheet } from 'xlsx';
import { workbookToCells, WorkbookRequestError } from './workbook-cells';
import { SpreadsheetLimitError } from './workbook';

function workbook(sheet: WorkSheet): WorkBook {
  return { SheetNames: ['Sheet1'], Sheets: { Sheet1: sheet } };
}

/** Feature read-run-file: the cells `read_run_file` gives of a spreadsheet. */
describe('workbookToCells', () => {
  const spending = (): WorkSheet => ({
    '!ref': 'A1:B14',
    A1: { t: 's', v: 'mois' },
    B2: { t: 'n', v: 10 },
    B13: { t: 'n', v: 120 },
    B14: { t: 'n', f: 'SUM(B2:B13)', v: 130 },
  });
  const request = { maxCells: 500, maxCellChars: 1000 };

  it('gives the shown value and the formula', () => {
    expect(workbookToCells(workbook(spending()), utils, { ...request, range: 'B14' })).toEqual({
      sheet: 'Sheet1',
      range: 'B14',
      cells: [{ address: 'B14', value: '130', formula: 'SUM(B2:B13)' }],
      truncated: false,
    });
  });

  it('gives an empty value for a formula without a cached value', () => {
    const sheet: WorkSheet = { '!ref': 'A1', A1: { t: 'n', f: 'SUM(B1:B2)' } };
    expect(workbookToCells(workbook(sheet), utils, request).cells).toEqual([
      { address: 'A1', value: '', formula: 'SUM(B1:B2)' },
    ]);
  });

  it('keeps a range that overflows the used area to the used area', () => {
    const result = workbookToCells(workbook(spending()), utils, { ...request, range: 'B13:Z9999' });
    expect(result.cells.map((cell) => cell.address)).toEqual(['B13', 'B14']);
  });

  it('reads a sheet whose declared dimension Excel inflated to whole columns', () => {
    const sheet: WorkSheet = { '!ref': 'A1:XFD1048576', A1: { t: 's', v: 'x' } };
    expect(workbookToCells(workbook(sheet), utils, request).cells).toEqual([
      { address: 'A1', value: 'x' },
    ]);
  });

  it('refuses a range larger than the traversal cap', () => {
    // Content in both corners: the used range really covers 26 x 20 000 cells.
    const sheet: WorkSheet = {
      '!ref': 'A1:Z20000',
      A1: { t: 's', v: 'x' },
      Z20000: { t: 's', v: 'y' },
    };
    expect(() => workbookToCells(workbook(sheet), utils, request)).toThrow(SpreadsheetLimitError);
  });

  it.each(['D20:A1', 'A20:D1', 'D1:A20'])('refuses the inverted range %s by name', (range) => {
    expect(() => workbookToCells(workbook(spending()), utils, { ...request, range })).toThrow(
      'The range must go from its top-left cell to its bottom-right cell, such as A1:D20.',
    );
  });

  it('refuses a range outside A1 notation', () => {
    expect(() => workbookToCells(workbook(spending()), utils, { ...request, range: 'B' })).toThrow(
      WorkbookRequestError,
    );
  });

  it.each(['__proto__', 'constructor', 'toString', 'Absent'])(
    'answers Sheet not found for the sheet name %s',
    (sheet) => {
      expect(() => workbookToCells(workbook(spending()), utils, { ...request, sheet })).toThrow(
        'Sheet not found',
      );
    },
  );

  it('cuts a long value and a long formula in the worker and marks the cell', () => {
    const sheet: WorkSheet = {
      '!ref': 'A1',
      A1: { t: 's', f: `"${'f'.repeat(50)}"`, v: 'v'.repeat(50) },
    };
    const [cell] = workbookToCells(workbook(sheet), utils, { maxCells: 5, maxCellChars: 10 }).cells;
    expect(cell).toEqual({
      address: 'A1',
      value: 'v'.repeat(10),
      formula: `"${'f'.repeat(9)}`,
      cut: true,
    });
  });

  it('stops at maxCells and says so', () => {
    const result = workbookToCells(workbook(spending()), utils, { ...request, maxCells: 2 });
    expect(result.cells).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });
});
