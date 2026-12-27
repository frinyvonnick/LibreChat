import type { FormattedMessageWithContent } from './client';

type AttachedFile = { file_id?: string | null; filename?: string | null };

/** Snotra: longest file name, in characters, that the note quotes; a longer one is cut. */
export const ATTACHED_FILE_NAME_MAX_LENGTH = 255;
const LINE_BREAKS = /[\r\n\u0085\u2028\u2029]+/g;

/** One line, capped, quoted: a crafted name cannot pass for the note or for an id. */
function quoteFileName(filename: string | null | undefined): string {
  const oneLine = (filename ?? '').replace(LINE_BREAKS, ' ').trim() || 'file';
  const capped =
    oneLine.length > ATTACHED_FILE_NAME_MAX_LENGTH
      ? `${oneLine.slice(0, ATTACHED_FILE_NAME_MAX_LENGTH)}…`
      : oneLine;
  return JSON.stringify(capped);
}

/**
 * Snotra: names a user turn's attached files, with their ids, after its text. A file that
 * reaches the model only through tools (`llmDeliveryPath: none`) otherwise leaves no trace in
 * the prompt, and the model may answer that nothing is attached (recette du 27/12). Only the
 * name and the id are read: the stored message keeps both, so the turn reads the same once it
 * is history and the prompt prefix stays byte-identical.
 * @returns whether a note was added
 */
export function appendAttachedFilesNote(
  formattedMessage: FormattedMessageWithContent,
  files?: readonly (AttachedFile | null | undefined)[] | null,
): boolean {
  if (formattedMessage.role !== 'user' || !files?.length) {
    return false;
  }
  const named = new Map<string, string>();
  for (const file of files) {
    if (file?.file_id && !named.has(file.file_id)) {
      named.set(file.file_id, `${quoteFileName(file.filename)} (file_id: ${file.file_id})`);
    }
  }
  if (named.size === 0) {
    return false;
  }
  const note = `Attached files: ${[...named.values()].join(', ')}`;
  const { content } = formattedMessage;
  if (Array.isArray(content)) {
    formattedMessage.content = [...content, { type: 'text', text: note }];
  } else {
    formattedMessage.content = content ? `${content}\n\n${note}` : note;
  }
  return true;
}
