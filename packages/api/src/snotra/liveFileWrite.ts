/**
 * Fork (snotra) live-file-write: the file a chosen agent writes with `create_file` fills on the
 * attached machine while the model is still streaming its arguments.
 *
 * LibreChat runs a tool only once its arguments are whole, so the machine used to receive the
 * file in one block. The SDK already forwards every argument delta of a child, foreground or
 * background, as an `ON_SUBAGENT_UPDATE` with phase `run_step_delta` (`SubagentExecutor`,
 * `sanitizeAgentToolCall` keeps `args`). This module folds those deltas per call, reads the
 * `path` and `content` fields of the unfinished JSON, and writes the content read so far to the
 * attached workspace through the same `write_file` operation the real call uses. One write per
 * call is in flight at a time; the newest content replaces any that waited.
 *
 * The real call stays the authority: before it writes, `settle` stops the previews of that call
 * and waits for the one in flight, so its whole content lands last. A preview never replaces a
 * file that existed before: it writes a file it creates, or one whose call already said
 * `overwrite: true`. A stopped child leaves the content written so far. A failed preview is
 * logged and ends the previews of its call; it never fails the run.
 *
 * An `edit_file` streams the same way (27/12, « la modification doit aussi être streamée »), in
 * either form, `old_text` and `new_text` or a batch of `edits` read item by item: Qwen4 wrote
 * `path`, then `edits`, each `old_text` before its `new_text` (bench of 27/12). Once the first
 * `old_text` has arrived whole, the file is read once, through the machine's exact
 * `preview_edit`: when that text is found exactly once, each preview writes the file with the
 * new text read so far in its place, the edits before it applied whole. An old text not found
 * exactly once, or a file with a BOM: no preview, or no more of it, and the real call decides.
 * Before the real call edits, `settle` puts the original back, so the call finds the text it
 * replaces and its own matching has the last word. An edit that does not apply, whatever the
 * reason, leaves the file as it was: the original comes back when its call is refused,
 * forgotten, or when its previews must end. A stop leaves the file as it is at the stop, half
 * edited if need be, and never puts the original back (decision of 27/12, « le fichier reste en
 * l'état »): its step closed by the SDK, its child stopped or failed. The
 * original is put back only over the file a preview of the call left, checked by the machine
 * against its hash, so a change made meanwhile is never undone; when it cannot be, `settle`
 * says so and the real call does not edit. The path of a call is the first one it gives, and
 * one call at a time previews a given file.
 */
import { logger } from '@librechat/data-schemas';
import type { TLiveFileWriteConfig } from 'librechat-data-provider';
import type { LCTool, LCToolRegistry } from '@librechat/agents';
import { WORKSPACE_WRITE_MAX_BYTES } from '~/code/workspace';

/** The tool whose `content` argument streams into the file. */
const STREAMED_TOOL_NAME = 'create_file';
/** The tool whose new text streams in place of the text it replaces. */
const STREAMED_EDIT_TOOL_NAME = 'edit_file';
export type StreamedToolName = typeof STREAMED_TOOL_NAME | typeof STREAMED_EDIT_TOOL_NAME;
const STREAMED_TOOL_NAMES: ReadonlySet<string> = new Set([
  STREAMED_TOOL_NAME,
  STREAMED_EDIT_TOOL_NAME,
]);
/** The prefix every attached-workspace path carries (`attachedWorkspaceAuthoringPath`). */
const WORKSPACE_PREFIX = 'workspace/';
/** A writer, a call or a settled call unused this long is forgotten: the SDK ends a child at 30 minutes. */
export const LIVE_FILE_WRITE_IDLE_TTL_MS: number = 35 * 60 * 1000;

/**
 * `agentId` is the agent whose call streams and `subagentRunId` the child run that makes it, so
 * the target writes where that child works and asks whether that agent may write.
 */
export type LiveFileWriteRequest = {
  agentId: string;
  subagentRunId?: string;
  filePath: string;
  content: string;
  overwrite: boolean;
  /** The tool the call streams: the approval of a preview is the one of that tool. */
  toolName: StreamedToolName;
};
/**
 * Reads the file an edit previews, before any preview writes it: its text when `oldText` is
 * found in it exactly once, else undefined, and then no preview writes.
 */
export type LiveFileEditBaseReader = (
  request: Pick<LiveFileWriteRequest, 'agentId' | 'subagentRunId' | 'filePath'> & {
    oldText: string;
  },
) => Promise<string | undefined>;
/**
 * Puts back the original an edit's previews replaced, only when the file is still exactly
 * `expected`: true when it did, false when the file was something else.
 */
export type LiveFileEditRestorer = (
  request: Pick<LiveFileWriteRequest, 'agentId' | 'subagentRunId' | 'filePath'> & {
    expected: string;
    original: string;
  },
) => Promise<boolean>;
export type LiveFileWriteTarget = (request: LiveFileWriteRequest) => Promise<{ created: boolean }>;
export type LiveFileWriteEvent =
  | 'preview-written'
  | 'preview-failed'
  | 'preview-skipped-existing'
  | 'preview-skipped-unmatched'
  | 'preview-restore-failed'
  | 'preview-settled';

/** The part of an `ON_SUBAGENT_UPDATE` envelope this module reads. */
export type LiveFileWriteUpdate = {
  phase?: string;
  data?: unknown;
  subagentAgentId?: string;
  memberAgentId?: string;
  subagentRunId?: string;
};

export interface LiveFileWriter {
  /** Folds one update; returns the ids of the `create_file` calls it follows in it. */
  observe(update: LiveFileWriteUpdate): string[];
  /**
   * Ends the previews of a call, and of another call previewing its file, and waits for the one
   * in flight; says if a preview created its file, and if an edited file is back as it was.
   */
  settle(toolCallId: string): Promise<{ createdByPreview: boolean; restored: boolean }>;
}

type FieldValue = string | boolean | number | null;
type Field = { value: FieldValue; complete: boolean };

/**
 * What has been read of the top-level object of a call's arguments. Reading resumes where it
 * stopped: a string value still streaming keeps its decoded part and the position to go on
 * from, so a call costs a time proportional to its arguments, not to their square.
 */
type ArgumentScan = {
  started: boolean;
  /** Where the next key, or the comma before it, starts. */
  position: number;
  open?: { key: string; value: string; position: number };
  fields: Map<string, Field>;
  /** An array of objects being read (`edits`), each item a scan of its own. */
  list?: ListScan;
  /** An item of a list whose closing brace was read. */
  closed?: boolean;
};

/** The array of objects of the key {@link LISTED_KEY}, read as far as it arrived. */
type ListScan = { items: ArgumentScan[]; position: number; done: boolean; invalid?: boolean };

/** The one key whose array of objects is read item by item: the batch of an `edit_file`. */
const LISTED_KEY = 'edits';

function createScan(): ArgumentScan {
  return { started: false, position: 0, fields: new Map() };
}

/** Reads as far as `json` allows from where `scan` stopped. */
function advanceScan(scan: ArgumentScan, json: string): void {
  if (scan.list?.invalid === true) return;
  if (!scan.started) {
    const position = skipSpace(json, scan.position);
    if (json[position] !== '{') return;
    scan.started = true;
    scan.position = position + 1;
  }
  for (;;) {
    if (scan.list != null && !scan.list.done) {
      advanceList(scan.list, json);
      if (!scan.list.done) return;
      scan.position = scan.list.position;
      continue;
    }
    if (scan.open != null) {
      const read = continueString(json, scan.open.position, scan.open.value);
      scan.open.value = read.value;
      scan.open.position = read.end;
      scan.fields.set(scan.open.key, { value: read.value, complete: read.complete });
      if (!read.complete) return;
      scan.position = read.end;
      scan.open = undefined;
      continue;
    }
    let position = skipSpace(json, scan.position);
    if (json[position] === ',') position = skipSpace(json, position + 1);
    if (json[position] !== '"') return;
    const name = readString(json, position);
    if (!name.complete) return;
    position = skipSpace(json, name.end);
    if (json[position] !== ':') return;
    position = skipSpace(json, position + 1);
    if (position >= json.length) return;
    if (json[position] === '"') {
      scan.open = { key: name.value, value: '', position: position + 1 };
      continue;
    }
    if (json[position] === '[' && name.value === LISTED_KEY && scan.list == null) {
      scan.fields.set(name.value, { value: null, complete: false });
      scan.list = { items: [], position: position + 1, done: false };
      continue;
    }
    const end = skipValue(json, position);
    if (end === undefined) return;
    const literal = readLiteral(json, position);
    if (literal != null) scan.fields.set(name.value, literal);
    scan.position = end;
  }
}

/** Reads the items of a list as far as `json` allows; anything but objects ends it. */
function advanceList(list: ListScan, json: string): void {
  for (;;) {
    const current = list.items[list.items.length - 1];
    if (current != null && current.closed !== true) {
      advanceScan(current, json);
      if (current.open != null || (current.list != null && !current.list.done)) return;
      const end = skipSpace(json, current.position);
      if (json[end] !== '}') return;
      current.closed = true;
      list.position = end + 1;
      continue;
    }
    let position = skipSpace(json, list.position);
    if (json[position] === ',') position = skipSpace(json, position + 1);
    if (position >= json.length) return;
    if (json[position] === '{') {
      list.items.push({ started: true, position: position + 1, fields: new Map() });
      list.position = position + 1;
      continue;
    }
    list.done = true;
    if (json[position] === ']') list.position = position + 1;
    else list.invalid = true;
    return;
  }
}

/**
 * One top-level field of a JSON object whose text may stop anywhere. A string cut in the middle
 * gives what arrived, without an escape left unfinished; a key whose value has not started, or
 * whose name is cut, gives undefined. Values of other keys are skipped, nested ones included.
 */
export function readStreamedField(json: string, key: string): Field | undefined {
  const scan = createScan();
  advanceScan(scan, json);
  return scan.fields.get(key);
}

function skipSpace(json: string, position: number): number {
  while (position < json.length && /\s/.test(json[position])) position += 1;
  return position;
}

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/**
 * Decodes a string from `position`, just past its opening quote or where an earlier read
 * stopped, onto `value`. `end` is past the closing quote when complete, else where to resume:
 * an escape cut in the middle is left for the next read.
 */
function continueString(
  json: string,
  position: number,
  value: string,
): { value: string; complete: boolean; end: number } {
  while (position < json.length) {
    const character = json[position];
    if (character === '"') return { value, complete: true, end: position + 1 };
    if (character !== '\\') {
      value += character;
      position += 1;
      continue;
    }
    const escape = json[position + 1];
    if (escape === undefined) break;
    if (escape === 'u') {
      const hex = json.slice(position + 2, position + 6);
      if (hex.length < 4) break;
      value += String.fromCharCode(Number.parseInt(hex, 16));
      position += 6;
      continue;
    }
    value += ESCAPES[escape] ?? escape;
    position += 2;
  }
  return { value, complete: false, end: position };
}

/** The string starting at the quote at `start`. */
function readString(
  json: string,
  start: number,
): { value: string; complete: boolean; end: number } {
  return continueString(json, start + 1, '');
}

function readLiteral(json: string, position: number): Field | undefined {
  const literal = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s*[,}])/.exec(
    json.slice(position, position + 64),
  );
  if (literal == null) return undefined;
  return { value: JSON.parse(literal[1]) as FieldValue, complete: true };
}

/** The position past the value at `position`, or undefined when it has not ended yet. */
function skipValue(json: string, position: number): number | undefined {
  let depth = 0;
  while (position < json.length) {
    const character = json[position];
    if (character === '"') {
      const read = readString(json, position);
      if (!read.complete) return undefined;
      position = read.end;
      if (depth === 0) return position;
      continue;
    }
    if (character === '{' || character === '[') depth += 1;
    if (character === '}' || character === ']') {
      if (depth === 0) return position;
      depth -= 1;
      if (depth === 0) return position + 1;
    }
    if (character === ',' && depth === 0) return position;
    position += 1;
  }
  return undefined;
}

/** The relative path of a `workspace/...` argument, or undefined for any other path. */
function workspaceRelativePath(path: string): string | undefined {
  if (!path.startsWith(WORKSPACE_PREFIX)) return undefined;
  const relative = path.slice(WORKSPACE_PREFIX.length);
  if (relative === '' || relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return undefined;
  if (relative.split(/[\\/]/).some((segment) => segment === '..' || segment === ''))
    return undefined;
  return relative;
}

type CallState = {
  key: string;
  name?: string;
  toolCallId?: string;
  agentId?: string;
  subagentRunId?: string;
  args: string;
  scan: ArgumentScan;
  lastUsed: number;
  /** Content waiting for the write in flight to end. */
  pending?: LiveFileWriteRequest;
  /** Length of the content last written: streamed content only grows. */
  lastWrittenLength?: number;
  /** The edits a waiting edit preview writes, its new texts read so far. */
  pendingEdits?: TextEditPreview[];
  inFlight?: Promise<void>;
  closed: boolean;
  createdByPreview: boolean;
  /** The file existed and the call has not said `overwrite: true` yet. */
  existing: boolean;
  /** The file an edit's previews start from, once read: null when it gets no preview. */
  editBase?: EditBase | null;
  /** The file the call changes: its first whole `path`. */
  filePath?: string;
  /** The content of the last edit preview sent, counted before its write answers. */
  lastPreview?: string;
  /** The content of the last edit preview whose write answered. */
  confirmedPreview?: string;
  /** Set once the call's previews end: whether the file is as before them. */
  restoring?: Promise<boolean>;
};

/** One edit of a call: its whole old text, and its new text as far as it arrived. */
type TextEditPreview = { oldText: string; newText: string };
/** The file an edit's previews start from, as it was before any of them. */
type EditBase = { filePath: string; original: string };

/** `text` with `oldText`, found there exactly once, replaced; null when it is not. */
function replaceOnce(text: string, oldText: string, newText: string): string | null {
  const start = text.indexOf(oldText);
  if (start < 0 || text.indexOf(oldText, start + 1) >= 0) return null;
  return text.slice(0, start) + newText + text.slice(start + oldText.length);
}

/** The file with each edit applied in turn, as the machine does; null when one misses or repeats. */
function applyEdits(original: string, edits: readonly TextEditPreview[]): string | null {
  let text: string | null = original;
  for (const edit of edits) {
    text = text == null ? null : replaceOnce(text, edit.oldText, edit.newText);
  }
  return text;
}

/** The edits of a call's arguments read so far, up to the one whose new text streams. */
function streamedEdits(scan: ArgumentScan): TextEditPreview[] | null {
  const read = (fields: Map<string, Field>): TextEditPreview | 'wait' | null => {
    const oldText = fields.get('old_text');
    if (oldText == null || !oldText.complete) return 'wait';
    if (typeof oldText.value !== 'string' || oldText.value === '') return null;
    const newText = fields.get('new_text');
    if (newText == null) return 'wait';
    if (typeof newText.value !== 'string') return null;
    return { oldText: oldText.value, newText: newText.value };
  };
  if (!scan.fields.has(LISTED_KEY)) {
    const edit = read(scan.fields);
    if (edit === 'wait') return [];
    return edit === null ? null : [edit];
  }
  if (scan.list == null || scan.list.invalid === true) return null;
  const edits: TextEditPreview[] = [];
  for (const item of scan.list.items) {
    const edit = read(item.fields);
    if (edit === null) return null;
    if (edit === 'wait') break;
    edits.push(edit);
    if (item.closed !== true) break;
  }
  return edits;
}

type ToolCallDelta = { id?: string; name?: string; args?: unknown; index?: number };

/**
 * Calls the real `create_file` already settled, even through a writer that had not seen them
 * yet: a preview that comes after the real call must never write over it.
 */
const settledToolCalls = new Map<string, number>();

function dropExpired(entries: Map<string, number>, now: number): void {
  for (const [key, time] of entries) {
    if (now - time > LIVE_FILE_WRITE_IDLE_TTL_MS) entries.delete(key);
  }
}

export function createLiveFileWriter(options: {
  target: LiveFileWriteTarget;
  agentIds: readonly string[];
  /** With {@link restoreEdit}, edits are previewed; without either, they are not. */
  readEditBase?: LiveFileEditBaseReader;
  restoreEdit?: LiveFileEditRestorer;
  log?: (event: LiveFileWriteEvent, detail?: Record<string, unknown>) => void;
}): LiveFileWriter {
  const agents = new Set(options.agentIds);
  const calls = new Map<string, CallState>();
  const callKeysById = new Map<string, string>();
  /** Calls ended (settled, failed or of another tool): their later deltas are dropped. */
  const ignoredKeys = new Map<string, number>();
  /** Calls settled before this writer saw them. */
  const settledHere = new Map<string, number>();
  /**
   * The call that previews each file: one at a time, so a preview never builds on another. A
   * closed call keeps its file until its restore ends.
   */
  const pathLocks = new Map<string, string>();
  /** Files a restore could not put back: no more previews on them in this run. */
  const unrestoredPaths = new Set<string>();
  const log = options.log ?? (() => undefined);

  function release(state: CallState): void {
    if (state.filePath != null && pathLocks.get(state.filePath) === state.key)
      pathLocks.delete(state.filePath);
  }

  function forget(state: CallState, now: number): void {
    if (calls.get(state.key) === state) calls.delete(state.key);
    if (state.toolCallId != null) callKeysById.delete(state.toolCallId);
    // A closed call frees its file once its restore ends.
    if (state.restoring == null) release(state);
    ignoredKeys.set(state.key, now);
  }

  /** Puts back the original under an edit's previews, only over the file one of them left. */
  async function restore(state: CallState): Promise<boolean> {
    const base = state.editBase;
    if (base == null || state.lastPreview == null) return true;
    if (options.restoreEdit == null || state.agentId == null) return false;
    const request = {
      agentId: state.agentId,
      ...(state.subagentRunId != null ? { subagentRunId: state.subagentRunId } : {}),
      filePath: base.filePath,
      original: base.original,
    };
    // The last write may not have reached the file: then the one before it did, or none did.
    const candidates = new Set([state.lastPreview, state.confirmedPreview ?? base.original]);
    try {
      for (const expected of candidates) {
        if (await options.restoreEdit({ ...request, expected })) return true;
      }
    } catch (error) {
      log('preview-restore-failed', {
        toolCallId: state.toolCallId,
        message: (error as Error)?.message,
      });
      return false;
    }
    log('preview-restore-failed', { toolCallId: state.toolCallId, changed: true });
    return false;
  }

  /**
   * Ends the previews of a call and frees its file; an edit that wrote puts the original back.
   * Resolves to whether the file is as before the call's previews.
   */
  function close(state: CallState, keepFile = false): Promise<boolean> {
    state.closed = true;
    state.pending = undefined;
    state.pendingEdits = undefined;
    state.restoring ??= (async () => {
      while (state.inFlight != null) await state.inFlight;
      if (keepFile) {
        release(state);
        return false;
      }
      const restored = await restore(state);
      if (!restored && state.filePath != null) unrestoredPaths.add(state.filePath);
      release(state);
      return restored;
    })();
    return state.restoring;
  }

  /** Closes a call no real call will settle: refused, cut, its step or child ended, or idle. */
  function end(state: CallState): void {
    void close(state).then(() => forget(state, Date.now()));
  }

  /** Closes a stopped call: its file stays as the stop left it. */
  function endKeepingFile(state: CallState): void {
    void close(state, true).then(() => forget(state, Date.now()));
  }

  function dropIdleCalls(now: number): void {
    for (const state of calls.values()) {
      if (state.inFlight == null && now - state.lastUsed > LIVE_FILE_WRITE_IDLE_TTL_MS) end(state);
    }
    dropExpired(ignoredKeys, now);
    dropExpired(settledHere, now);
  }

  /** The state of a call this writer follows; undefined once it is ended or not its business. */
  function follow(
    key: string,
    delta: ToolCallDelta,
    update: LiveFileWriteUpdate,
    now: number,
  ): CallState | undefined {
    if (ignoredKeys.has(key)) return undefined;
    let state = calls.get(key);
    if (state == null) {
      state = {
        key,
        args: '',
        scan: createScan(),
        lastUsed: now,
        closed: false,
        createdByPreview: false,
        existing: false,
      };
      calls.set(key, state);
    }
    state.lastUsed = now;
    if (typeof delta.name === 'string' && delta.name !== '') state.name = delta.name;
    if (typeof delta.id === 'string' && delta.id !== '') {
      state.toolCallId = delta.id;
      callKeysById.set(delta.id, key);
    }
    const agentId = update.memberAgentId ?? update.subagentAgentId;
    if (agentId != null) state.agentId = agentId;
    if (update.subagentRunId != null) state.subagentRunId = update.subagentRunId;
    const otherTool = state.name != null && !STREAMED_TOOL_NAMES.has(state.name);
    const otherAgent = state.agentId == null || !agents.has(state.agentId);
    const settled =
      state.toolCallId != null &&
      (settledHere.has(state.toolCallId) || settledToolCalls.has(state.toolCallId));
    if (otherTool || otherAgent || settled) {
      forget(state, now);
      return undefined;
    }
    return state;
  }

  /**
   * Fixes the file of a call at its first whole `path` and takes that file for it. `end` when
   * the call must stop: the file is taken by another call, or a second `path` key came.
   */
  function claimPath(state: CallState): 'wait' | 'ready' | 'end' {
    const path = state.scan.fields.get('path');
    if (state.filePath == null) {
      if (path == null || !path.complete || typeof path.value !== 'string') return 'wait';
      const filePath = workspaceRelativePath(path.value);
      if (filePath == null) return 'end';
      state.filePath = filePath;
      if (unrestoredPaths.has(filePath)) return 'end';
      const holder = pathLocks.get(filePath);
      if (holder != null && holder !== state.key) return 'end';
      pathLocks.set(filePath, state.key);
      return 'ready';
    }
    const unchanged =
      path?.complete === true && path.value === `${WORKSPACE_PREFIX}${state.filePath}`;
    return unchanged ? 'ready' : 'end';
  }

  /** The base of an edit, read once before its first preview; null when it gets none. */
  async function editBase(state: CallState, request: LiveFileWriteRequest, oldText: string) {
    if (options.readEditBase == null) return null;
    if (state.editBase === undefined) {
      const text = await options.readEditBase({
        agentId: request.agentId,
        ...(request.subagentRunId != null ? { subagentRunId: request.subagentRunId } : {}),
        filePath: request.filePath,
        oldText,
      });
      state.editBase =
        text == null || replaceOnce(text, oldText, '') == null
          ? null
          : { filePath: request.filePath, original: text };
    }
    return state.editBase;
  }

  /** Writes one preview; an edit's carries the new text read so far in place of the old one. */
  async function writePreview(
    state: CallState,
    request: LiveFileWriteRequest,
    edits: readonly TextEditPreview[] | undefined,
  ): Promise<{ created: boolean; written: boolean }> {
    if (request.toolName !== STREAMED_EDIT_TOOL_NAME) {
      return { ...(await options.target(request)), written: true };
    }
    if (edits == null || edits.length === 0) return { created: false, written: false };
    const base = await editBase(state, request, edits[0].oldText);
    if (state.closed) return { created: false, written: false };
    const content = base == null ? null : applyEdits(base.original, edits);
    // The original comes back through an edit of the whole file, under the worker's size cap.
    const restorable =
      base != null &&
      content != null &&
      2 * Math.max(Buffer.byteLength(content), Buffer.byteLength(base.original)) <=
        WORKSPACE_WRITE_MAX_BYTES;
    if (content == null || !restorable) {
      log('preview-skipped-unmatched', { toolCallId: state.toolCallId });
      void close(state);
      return { created: false, written: false };
    }
    // Counted as written before the write answers: it may land and still fail on the way back.
    state.lastPreview = content;
    const result = await options.target({ ...request, content });
    state.confirmedPreview = content;
    return { ...result, written: true };
  }

  function startWrite(state: CallState): void {
    if (state.inFlight != null || state.pending == null || state.closed) return;
    // A file an earlier preview of this call created is the call's own: decided when the write
    // starts, since that preview may have ended while this content waited.
    const request = {
      ...state.pending,
      overwrite: state.pending.overwrite || state.createdByPreview,
    };
    const edits = state.pendingEdits;
    state.pending = undefined;
    state.pendingEdits = undefined;
    state.inFlight = writePreview(state, request, edits)
      .then((result) => {
        if (!result.written) return;
        if (result.created) state.createdByPreview = true;
        state.lastWrittenLength = request.content.length;
        log('preview-written', {
          toolCallId: state.toolCallId,
          characters: request.content.length,
        });
      })
      .catch((error: { upstreamStatus?: number; upstreamCode?: string }) => {
        if (
          error?.upstreamStatus === 409 &&
          error.upstreamCode === 'FILE_EXISTS' &&
          !request.overwrite
        ) {
          state.existing = true;
          log('preview-skipped-existing', { toolCallId: state.toolCallId });
          return;
        }
        log('preview-failed', { toolCallId: state.toolCallId });
        void close(state);
      })
      .finally(() => {
        state.inFlight = undefined;
        startWrite(state);
      });
  }

  function previewEdit(state: CallState, agentId: string, filePath: string): void {
    const edits = streamedEdits(state.scan);
    if (edits == null) {
      void close(state);
      return;
    }
    if (edits.length === 0 || edits[edits.length - 1].newText === '') return;
    // New texts only grow, and an edit only follows another: their total length says what is new.
    const progress = edits.reduce((total, edit) => total + edit.newText.length + 1, 0);
    const known = state.pending?.content.length ?? state.lastWrittenLength;
    if (progress === known) return;
    state.pending = {
      agentId,
      ...(state.subagentRunId != null ? { subagentRunId: state.subagentRunId } : {}),
      filePath,
      // Stands for the edits until the write composes the file: only its length is read before.
      content: ' '.repeat(progress),
      overwrite: true,
      toolName: STREAMED_EDIT_TOOL_NAME,
    };
    state.pendingEdits = edits;
    startWrite(state);
  }

  function preview(state: CallState): void {
    if (state.closed || state.name == null || state.agentId == null) return;
    if (!STREAMED_TOOL_NAMES.has(state.name)) return;
    const edit = state.name === STREAMED_EDIT_TOOL_NAME;
    if (edit && (options.readEditBase == null || options.restoreEdit == null)) {
      void close(state);
      return;
    }
    advanceScan(state.scan, state.args);
    const claim = claimPath(state);
    if (claim === 'end') void close(state);
    if (claim !== 'ready' || state.filePath == null) return;
    if (edit) {
      previewEdit(state, state.agentId, state.filePath);
      return;
    }
    const { fields } = state.scan;
    const content = fields.get(STREAMED_CONTENT_FIELD) ?? fields.get('content');
    if (content == null || typeof content.value !== 'string') return;
    const overwrite = fields.get('overwrite')?.value === true;
    if (state.existing && !overwrite) return;
    const known = state.pending?.content.length ?? state.lastWrittenLength;
    if (content.value.length === known || (content.value === '' && known == null)) return;
    state.pending = {
      agentId: state.agentId,
      ...(state.subagentRunId != null ? { subagentRunId: state.subagentRunId } : {}),
      filePath: state.filePath,
      content: content.value,
      overwrite: overwrite || state.createdByPreview,
      toolName: STREAMED_TOOL_NAME,
    };
    startWrite(state);
  }

  /**
   * Ends the calls an update says will not be settled: a tool call answered without its real
   * call settling it (refused by a card or a hook, cut) puts its original back; the open steps
   * the SDK closes, and every call of a child that stopped or failed, keep their file.
   */
  function observeEnding(update: LiveFileWriteUpdate): void {
    const data = update.data as
      | { id?: unknown; result?: { tool_call?: { id?: unknown } } }
      | undefined;
    if (update.phase === 'stop' || update.phase === 'error') {
      for (const state of calls.values())
        if (state.subagentRunId === update.subagentRunId) endKeepingFile(state);
      return;
    }
    if (update.phase === 'run_step_completed') {
      const toolCallId = data?.result?.tool_call?.id;
      const key = typeof toolCallId === 'string' ? callKeysById.get(toolCallId) : undefined;
      const state = key == null ? undefined : calls.get(key);
      if (state != null) end(state);
      return;
    }
    if (update.phase === 'run_step_closed' && typeof data?.id === 'string') {
      for (const state of calls.values())
        if (state.key.startsWith(`${data.id}:`)) endKeepingFile(state);
    }
  }

  return {
    observe(update) {
      const agentId = update.memberAgentId ?? update.subagentAgentId;
      if (agentId != null && !agents.has(agentId)) return [];
      const now = Date.now();
      dropIdleCalls(now);
      observeEnding(update);
      const data = update.data as
        | {
            id?: string;
            stepDetails?: { tool_calls?: ToolCallDelta[] };
            delta?: { tool_calls?: ToolCallDelta[] };
          }
        | undefined;
      if (data == null || typeof data.id !== 'string') return [];
      const followed: string[] = [];
      const note = (state: CallState | undefined) => {
        if (state?.toolCallId != null && !followed.includes(state.toolCallId))
          followed.push(state.toolCallId);
      };
      if (update.phase === 'run_step') {
        data.stepDetails?.tool_calls?.forEach((toolCall, position) => {
          note(follow(`${data.id}:${toolCall.index ?? position}`, toolCall, update, now));
        });
        return followed;
      }
      if (update.phase !== 'run_step_delta') return [];
      for (const [position, delta] of (data.delta?.tool_calls ?? []).entries()) {
        const state = follow(`${data.id}:${delta.index ?? position}`, delta, update, now);
        if (state == null) continue;
        if (typeof delta.args === 'string') state.args += delta.args;
        note(state);
        preview(state);
      }
      return followed;
    },
    async settle(toolCallId) {
      const key = callKeysById.get(toolCallId);
      const state = key == null ? undefined : calls.get(key);
      if (state == null) {
        settledHere.set(toolCallId, Date.now());
        return { createdByPreview: false, restored: true };
      }
      // The real call of a file another call previews: that preview goes away first.
      const holder = state.filePath == null ? undefined : pathLocks.get(state.filePath);
      const other = holder == null || holder === state.key ? undefined : calls.get(holder);
      const otherRestored = other == null ? true : await close(other);
      const restored = (await close(state)) && otherRestored;
      forget(state, Date.now());
      log('preview-settled', { toolCallId, createdByPreview: state.createdByPreview, restored });
      return { createdByPreview: state.createdByPreview, restored };
    },
  };
}

type Registered = { writer: LiveFileWriter; lastUsed: number };
const writersByRun = new Map<string, Registered>();
const writersByToolCall = new Map<string, Registered>();

function dropIdleWriters(now: number): void {
  for (const registry of [writersByRun, writersByToolCall]) {
    for (const [id, registered] of registry) {
      if (now - registered.lastUsed > LIVE_FILE_WRITE_IDLE_TTL_MS) registry.delete(id);
    }
  }
  dropExpired(settledToolCalls, now);
}

/** Gives a run its writer: the updates of its children, foreground or background, go to it. */
export function registerLiveFileWriter(runId: string, writer: LiveFileWriter): void {
  const now = Date.now();
  dropIdleWriters(now);
  writersByRun.set(runId, { writer, lastUsed: now });
}

/** Feeds one child update of a run to the run's writer, if it has one. Never throws. */
export function observeLiveFileWrite(runId: string | undefined, update: LiveFileWriteUpdate): void {
  if (runId == null) return;
  const registered = writersByRun.get(runId);
  if (registered == null) return;
  registered.lastUsed = Date.now();
  try {
    for (const toolCallId of registered.writer.observe(update))
      writersByToolCall.set(toolCallId, registered);
  } catch (error) {
    logger.warn('[snotra:liveFileWrite] update ignored', { message: (error as Error)?.message });
  }
}

/**
 * Before the real `create_file` of a call writes: see {@link LiveFileWriter.settle}. A call no
 * writer has seen yet is remembered as settled, so its previews are dropped when they come.
 */
export async function settleLiveFileWrite(
  toolCallId: string | undefined,
): Promise<{ createdByPreview: boolean; restored: boolean }> {
  if (toolCallId == null) return { createdByPreview: false, restored: true };
  const now = Date.now();
  dropIdleWriters(now);
  const registered = writersByToolCall.get(toolCallId);
  writersByToolCall.delete(toolCallId);
  if (registered == null) {
    settledToolCalls.set(toolCallId, now);
    return { createdByPreview: false, restored: true };
  }
  return registered.writer.settle(toolCallId);
}

/** The attached `create_file` argument that carries the content, in place of `content`. */
export const STREAMED_CONTENT_FIELD = 'text';

type FileParameters = {
  properties?: Record<string, unknown>;
  required?: readonly string[];
} & Record<string, unknown>;

/**
 * The schema of an attached `create_file`, its `content` named `text`. A model writes the
 * arguments in the order it reads them, and the Qwen4 template sorts the schema keys by name
 * (measured 27/12): `content` came before `overwrite` and `path`, so no file could be
 * previewed before its whole content had streamed. With `text`, the sorted order is
 * `overwrite`, `path`, `text` whatever the model, `overwrite` made required so it is not left
 * for the end. The call is read back by
 * {@link withStreamedFileContent}.
 */
export function streamedFileParameters<T>(parameters: T): T {
  const schema = parameters as FileParameters | undefined;
  const properties = schema?.properties;
  if (
    schema == null ||
    properties == null ||
    !('content' in properties) ||
    !('path' in properties)
  ) {
    return parameters;
  }
  const { content, ...rest } = properties;
  return {
    ...schema,
    properties: { ...rest, [STREAMED_CONTENT_FIELD]: content },
    // Qwen4 wrote an optional overwrite after the content (27/12): required, it comes before.
    required: Array.from(
      new Set([
        ...(schema.required ?? []).map((name) =>
          name === 'content' ? STREAMED_CONTENT_FIELD : name,
        ),
        ...('overwrite' in properties ? ['overwrite'] : []),
      ]),
    ).sort(),
  } as T;
}

/** The arguments of a `create_file` call, with `content` taken from `text` when only it came. */
export function withStreamedFileContent<T extends Record<string, unknown>>(
  args: T,
): T & { content?: unknown } {
  if (
    args == null ||
    typeof args !== 'object' ||
    'content' in args ||
    !(STREAMED_CONTENT_FIELD in args)
  )
    return args;
  return { ...args, content: args[STREAMED_CONTENT_FIELD] };
}

type ToolSurface = { toolDefinitions: LCTool[]; toolRegistry: LCToolRegistry | undefined };

/**
 * The tools a listed agent's model sees, its `create_file` content named `text`
 * ({@link streamedFileParameters}); any other agent's surface is returned as it is. The shared
 * definitions stay untouched: only this agent's copies change.
 */
export function streamedFileToolSurface(
  agentId: string | undefined,
  config: Partial<TLiveFileWriteConfig> | undefined,
  surface: ToolSurface,
): ToolSurface {
  if (agentId == null || config?.agentIds?.includes(agentId) !== true) return surface;
  const renamed = new Map<LCTool, LCTool>();
  const rename = (definition: LCTool): LCTool => {
    if (definition.name !== STREAMED_TOOL_NAME) return definition;
    let copy = renamed.get(definition);
    if (copy == null) {
      copy = { ...definition, parameters: streamedFileParameters(definition.parameters) };
      renamed.set(definition, copy);
    }
    return copy;
  };
  const toolRegistry =
    surface.toolRegistry == null
      ? undefined
      : (new Map(
          Array.from(surface.toolRegistry, ([name, definition]) => [name, rename(definition)]),
        ) as LCToolRegistry);
  return { toolDefinitions: surface.toolDefinitions.map(rename), toolRegistry };
}
