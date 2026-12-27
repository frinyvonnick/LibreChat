import { appendAttachedFilesNote, ATTACHED_FILE_NAME_MAX_LENGTH } from './attachedFilesNote';

describe('appendAttachedFilesNote', () => {
  const csv = { file_id: 'file-1', filename: 'ventes.csv', llmDeliveryPath: 'none' };

  it('names each attached file and its id after the text of a user turn', () => {
    const message = { role: 'user', content: 'Somme de la colonne quantite ?' };

    expect(appendAttachedFilesNote(message, [csv, { file_id: 'file-2', filename: 'b.png' }])).toBe(
      true,
    );
    expect(message.content).toBe(
      'Somme de la colonne quantite ?\n\nAttached files: "ventes.csv" (file_id: file-1), "b.png" (file_id: file-2)',
    );
  });

  it('writes the same note from the stored message, which keeps only the name and the id', () => {
    const current = { role: 'user', content: 'x' };
    const history = { role: 'user', content: 'x' };

    appendAttachedFilesNote(current, [csv]);
    appendAttachedFilesNote(history, [{ file_id: 'file-1', filename: 'ventes.csv' }]);

    expect(history.content).toBe(current.content);
  });

  it('adds a text part to array content without editing the shared array', () => {
    const parts = [{ type: 'text', text: 'Somme ?' }];
    const message = { role: 'user', content: parts };

    appendAttachedFilesNote(message, [csv]);

    expect(parts).toHaveLength(1);
    expect(message.content).toEqual([
      { type: 'text', text: 'Somme ?' },
      { type: 'text', text: 'Attached files: "ventes.csv" (file_id: file-1)' },
    ]);
  });

  it('names a file once, and keeps a file name on one line', () => {
    const message = { role: 'user', content: '' };

    appendAttachedFilesNote(message, [
      { file_id: 'file-1', filename: 'a\nb\u2028c\u2029d\u0085e.csv' },
      { file_id: 'file-1', filename: 'a\nb.csv' },
    ]);

    expect(message.content).toBe('Attached files: "a b c d e.csv" (file_id: file-1)');
  });

  it('quotes a file name, so a crafted name cannot pass for the note or for the id', () => {
    const message = { role: 'user', content: '' };

    appendAttachedFilesNote(message, [{ file_id: 'file-1', filename: 'x" (file_id: other) "y' }]);

    expect(message.content).toBe('Attached files: "x\\" (file_id: other) \\"y" (file_id: file-1)');
  });

  it('cuts a file name longer than the cap', () => {
    const message = { role: 'user', content: '' };

    appendAttachedFilesNote(message, [
      { file_id: 'file-1', filename: 'a'.repeat(ATTACHED_FILE_NAME_MAX_LENGTH + 50) },
    ]);

    expect(message.content).toBe(
      `Attached files: "${'a'.repeat(ATTACHED_FILE_NAME_MAX_LENGTH)}…" (file_id: file-1)`,
    );
  });

  it.each([
    ['an assistant turn', { role: 'assistant', content: 'ok' }, [csv]],
    ['a turn without files', { role: 'user', content: 'ok' }, []],
    ['files without an id', { role: 'user', content: 'ok' }, [{ filename: 'x.csv' }]],
  ])('leaves %s as it is', (_label, message, files) => {
    const before = JSON.stringify(message);

    expect(appendAttachedFilesNote(message, files)).toBe(false);
    expect(JSON.stringify(message)).toBe(before);
  });
});
