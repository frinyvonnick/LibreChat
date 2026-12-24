/**
 * Snotra: a personal machine skips, in a listing or a search, a directory that another program
 * keeps open (a terminal placed in it, an editor, a file explorer, a dev server watching it): it
 * cannot check that directory, so it leaves it out and says so in `skippedDirectories`. The fork
 * validates that field as strictly as the rest of the result and tells the model the result is
 * incomplete, which directory is missing, why, and what to do. A skip never uses `truncated`:
 * truncation means "continue with after_path", a skip means "fix something, then run again".
 */
export const SKIPPED_DIRECTORY_REASONS = ['held_by_another_program'] as const;
export type SkippedDirectoryReason = (typeof SKIPPED_DIRECTORY_REASONS)[number];
export interface SkippedDirectory {
  path: string;
  reason: SkippedDirectoryReason;
}

declare module '~/code/workspace' {
  interface WorkspaceListResult {
    skippedDirectories?: SkippedDirectory[];
  }
  interface WorkspaceSearchResult {
    skippedDirectories?: SkippedDirectory[];
  }
}

export const MAX_SKIPPED_DIRECTORIES = 100;
/** Bytes of skipped paths shown to the model; the count of the others follows. */
export const SKIPPED_DIRECTORIES_NOTICE_PATH_BYTES = 4096;

const SKIPPED_DIRECTORY_KEYS = new Set(['path', 'reason']);

const REASON_TEXT: Record<SkippedDirectoryReason, string> = {
  held_by_another_program:
    'another program keeps it open (a terminal placed in it, an editor, a file explorer, or a dev server watching it), so it could not be checked',
};

/**
 * The part of a workspace request this check reads. Declared here, not imported: `~/code/workspace`
 * imports this file, and a type import back would make a cycle.
 */
interface CheckedRequest {
  operation: string;
  workspaceId: string;
  path?: string;
}

/** The one-entry listing request built to check a skipped path. */
interface ListingRequest extends CheckedRequest {
  protocolVersion: 1;
  operation: 'list_files';
}

type ResultValidator<Request, Result> = (request: Request, value: unknown) => value is Result;
type ListingValidator = (request: ListingRequest, value: unknown) => boolean;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

/**
 * Wraps the upstream result check: a listing or a search may carry `skippedDirectories`, checked
 * here, and the rest of the result goes through the upstream check unchanged. A skipped path
 * passes the very rule upstream applies to a listed path (relative, safe, inside the requested
 * folder): it is checked as the only path of a one-entry listing of the same folder.
 */
export function acceptSkippedDirectories<Request extends CheckedRequest, Result>(
  validate: ResultValidator<Request | ListingRequest, Result>,
): ResultValidator<Request, Result> {
  return (request, value): value is Result => {
    if (
      (request.operation !== 'list_files' && request.operation !== 'search_text') ||
      !isRecord(value) ||
      !('skippedDirectories' in value)
    ) {
      return validate(request, value);
    }
    const { skippedDirectories, ...rest } = value;
    return (
      areValidSkippedDirectories(request, skippedDirectories, validate) && validate(request, rest)
    );
  };
}

function areValidSkippedDirectories(
  request: CheckedRequest,
  value: unknown,
  validate: ListingValidator,
): boolean {
  if (!Array.isArray(value) || value.length > MAX_SKIPPED_DIRECTORIES) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !Object.keys(entry).every((key) => SKIPPED_DIRECTORY_KEYS.has(key)) ||
      !SKIPPED_DIRECTORY_REASONS.includes(entry.reason as SkippedDirectoryReason) ||
      typeof entry.path !== 'string' ||
      seen.has(entry.path) ||
      !isListablePath(request, entry.path, validate)
    ) {
      return false;
    }
    seen.add(entry.path);
  }
  return true;
}

function isListablePath(
  request: CheckedRequest,
  path: string,
  validate: ListingValidator,
): boolean {
  return validate(
    {
      protocolVersion: 1,
      operation: 'list_files',
      workspaceId: request.workspaceId,
      ...(request.path == null ? {} : { path: request.path }),
    },
    {
      protocolVersion: 1,
      operation: 'list_files',
      workspaceId: request.workspaceId,
      paths: [path],
      truncated: false,
    },
  );
}

/** The paths of the skipped directories, for the file-name content filter. */
export function skippedDirectoryPaths(result: {
  skippedDirectories?: SkippedDirectory[];
}): string[] {
  return (result.skippedDirectories ?? []).map((directory) => directory.path);
}

const EMPTY_BUT_INCOMPLETE: Record<'list' | 'search', string> = {
  list: 'No files were found outside the skipped directories below.',
  search: 'No matches found outside the skipped directories below.',
};

/**
 * The sentence for an empty listing or search. With skipped directories it never keeps the
 * upstream sentence, which reads as complete; without them the upstream sentence is returned.
 */
export function emptyResultSentence(
  kind: 'list' | 'search',
  result: { skippedDirectories?: SkippedDirectory[] },
  upstreamSentence: string,
): string {
  return (result.skippedDirectories ?? []).length === 0
    ? upstreamSentence
    : EMPTY_BUT_INCOMPLETE[kind];
}

/**
 * What the model must know about skipped directories, to append after the rendered result,
 * truncation notice included. The caller takes its length off the readable bound before
 * rendering, so the result and this notice fit together. Empty without skipped directories.
 */
export function skippedDirectoriesNotice(result: {
  skippedDirectories?: SkippedDirectory[];
}): string {
  const skipped = result.skippedDirectories ?? [];
  return skipped.length === 0 ? '' : `\n\n${skippedNotice(skipped)}`;
}

function skippedNotice(skipped: SkippedDirectory[]): string {
  const count = skipped.length === 1 ? '1 directory was' : `${skipped.length} directories were`;
  const reasons = [...new Set(skipped.map((directory) => directory.reason))]
    .map((reason) => REASON_TEXT[reason])
    .join('; ');
  const lines: string[] = [];
  let bytes = 0;
  for (const directory of skipped) {
    const line = `- workspace/${directory.path}`;
    const lineBytes = Buffer.byteLength(line, 'utf8') + 1;
    if (bytes + lineBytes > SKIPPED_DIRECTORIES_NOTICE_PATH_BYTES) break;
    lines.push(line);
    bytes += lineBytes;
  }
  if (lines.length < skipped.length) {
    lines.push(`- and ${skipped.length - lines.length} more`);
  }
  return [
    `[result incomplete: ${count} skipped and their files are missing from this result, because ${reasons}. Ask the user to close that program or leave that directory, then run the tool again.]`,
    ...lines,
  ].join('\n');
}
