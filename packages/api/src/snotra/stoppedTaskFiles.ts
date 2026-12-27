/**
 * Fork (snotra) live-file-write: a stop or a failure never puts a file back (decision of 27/12,
 * « le fichier reste en l'état »). A task stopped while it created or edited a file leaves it as
 * the stop found it, half written if need be. The parent hears it with the end of the task,
 * whichever way it comes: the wake-up after a background task, the poll or the cancel of
 * `check_background_task`, or the result of a foreground launch that failed. It can then tell
 * the person and offer to finish or to undo.
 */
export const STOPPED_TASK_FILES_NOTE =
  'If this task was creating or editing files, they stay as they were when it stopped or ' +
  'failed, possibly half written: nothing was put back. Tell the person, and offer to finish ' +
  'or undo the change.';

const STOPPED_STATUSES: readonly string[] = ['cancelled', 'error'];

/** The payload of a task's end, with the note when the task stopped or failed. */
export function withStoppedTaskFilesNote<T extends { status?: unknown }>(
  payload: T,
): T | (T & { files_note: string }) {
  return typeof payload.status === 'string' && STOPPED_STATUSES.includes(payload.status)
    ? { ...payload, files_note: STOPPED_TASK_FILES_NOTE }
    : payload;
}
