import { Readable } from 'node:stream';
import type { TFile } from 'librechat-data-provider';
import type { WorkbookCellRequest, WorkbookCells } from '~/files/documents/workbook-cells';
import type { RunFileReaderDeps, RunFileReadLimits } from './read';
import { readRunFileContent, readStoredBytes, UNSUPPORTED_TYPE } from './read';

const limits: RunFileReadLimits = { maxCells: 500, maxLines: 400, maxOutputChars: 60_000 };

function file(filename: string, type: string): TFile {
  return { file_id: 'file-1', filename, type, bytes: 10 } as TFile;
}

function deps(overrides: Partial<RunFileReaderDeps> = {}): RunFileReaderDeps {
  return {
    limits,
    readBytes: jest.fn(async () => Buffer.from('')),
    readCells: jest.fn(async () => ({ sheet: 'S', range: 'A1', cells: [], truncated: false })),
    readDocumentText: jest.fn(async () => ''),
    ...overrides,
  };
}

const signal = new AbortController().signal;

async function readText(text: string, start_line?: number, overrides?: Partial<RunFileReadLimits>) {
  return readRunFileContent(
    file('notes.txt', 'text/plain'),
    { file_id: 'file-1', start_line },
    deps({ readBytes: async () => Buffer.from(text), limits: { ...limits, ...overrides } }),
    signal,
  );
}

describe('readRunFileContent, text', () => {
  it('numbers the lines from start_line', async () => {
    const result = await readText('a\nb\nc\n', 2);
    expect(result).toMatchObject({
      kind: 'text',
      start_line: 2,
      lines: [
        { line: 2, text: 'b' },
        { line: 3, text: 'c' },
      ],
      truncated: false,
    });
  });

  it('gives no line and no truncation when start_line is past the end', async () => {
    const result = await readText('a\nb\n', 9);
    expect(result).toMatchObject({ kind: 'text', lines: [], truncated: false });
  });

  it('stops at maxLines and says so', async () => {
    const result = await readText('a\nb\nc\n', 1, { maxLines: 2 });
    expect(result).toMatchObject({ lines: [{ line: 1 }, { line: 2 }], truncated: true });
  });

  it('keeps the whole answer, escaping and envelope included, within maxOutputChars', async () => {
    const text = Array.from({ length: 399 }, () => '"'.repeat(150)).join('\n');
    const result = await readText(text);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(limits.maxOutputChars);
    expect(result).toMatchObject({ kind: 'text', truncated: true });
  });

  it('cuts a line longer than the cap and marks it, never zero lines', async () => {
    const result = await readText(`${'x'.repeat(70_000)}\nnext`);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(limits.maxOutputChars);
    if (result.kind !== 'text') throw new Error('expected text');
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ line: 1, cut: true });
    expect(result.lines[0].text.length).toBeGreaterThan(50_000);
    expect(result.truncated).toBe(true);
  });

  it('reads the next line after a cut one with start_line', async () => {
    const result = await readText(`${'x'.repeat(70_000)}\nnext`, 2);
    expect(result).toMatchObject({ lines: [{ line: 2, text: 'next' }], truncated: false });
  });
});

describe('readRunFileContent, spreadsheet', () => {
  const longCells = (count: number, size: number) =>
    Array.from({ length: count }, (_, index) => ({
      address: `A${index + 1}`,
      value: 'v'.repeat(size),
      formula: `"${'f'.repeat(size)}"`,
    }));

  async function readSheet(cells: WorkbookCells['cells']) {
    const readCells = jest.fn(
      async (_path: string, _request: WorkbookCellRequest): Promise<WorkbookCells> => ({
        sheet: 'S',
        range: 'A1:A500',
        cells,
        truncated: false,
      }),
    );
    const result = await readRunFileContent(
      file('book.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      { file_id: 'file-1', range: 'A1:A500' },
      deps({ readBytes: async () => Buffer.from('PK'), readCells }),
      signal,
    );
    return { result, request: readCells.mock.calls[0][1] };
  }

  it('asks the worker to cut each cell, then fits 500 long cells in one quick pass', async () => {
    const started = performance.now();
    const { result, request } = await readSheet(longCells(500, 16_000));
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(500);
    expect(request.maxCellChars).toBeLessThanOrEqual(limits.maxOutputChars);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(limits.maxOutputChars);
    expect(result).toMatchObject({ kind: 'spreadsheet', truncated: true });
  });

  it('cuts a first cell too long for the answer and marks it', async () => {
    const { result } = await readSheet(longCells(2, 70_000));
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(limits.maxOutputChars);
    if (result.kind !== 'spreadsheet') throw new Error('expected cells');
    expect(result.cells).toHaveLength(1);
    expect(result.cells[0]).toMatchObject({ address: 'A1', cut: true });
    expect(result.truncated).toBe(true);
  });

  it('keeps every cell when they fit', async () => {
    const { result } = await readSheet([{ address: 'B14', value: '780', formula: 'SUM(B2:B13)' }]);
    expect(result).toMatchObject({
      cells: [{ address: 'B14', value: '780', formula: 'SUM(B2:B13)' }],
      truncated: false,
    });
  });
});

describe('readRunFileContent, types', () => {
  it('refuses a type it cannot read with UNSUPPORTED_TYPE, before reading bytes', async () => {
    const readBytes = jest.fn(async () => Buffer.from(''));
    await expect(
      readRunFileContent(
        file('photo.png', 'image/png'),
        { file_id: 'file-1' },
        deps({ readBytes }),
        signal,
      ),
    ).rejects.toThrow(UNSUPPORTED_TYPE);
    expect(readBytes).not.toHaveBeenCalled();
  });
});

describe('readStoredBytes', () => {
  it('collects the stream under the cap', async () => {
    await expect(readStoredBytes(Readable.from([Buffer.from('ab'), 'cd']), 4)).resolves.toEqual(
      Buffer.from('abcd'),
    );
  });

  it('refuses a stream past maxBytes', async () => {
    await expect(readStoredBytes(Readable.from([Buffer.from('abc'), 'de']), 4)).rejects.toThrow(
      'The file is too large to read here.',
    );
  });
});
