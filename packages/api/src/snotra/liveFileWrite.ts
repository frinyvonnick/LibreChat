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
 */
import { logger } from '@librechat/data-schemas';

/** The tool whose `content` argument streams into the file. */
const STREAMED_TOOL_NAME = 'create_file';
/** The prefix every attached-workspace path carries (`attachedWorkspaceAuthoringPath`). */
const WORKSPACE_PREFIX = 'workspace/';
/** A writer unused this long is dropped from the registry: the SDK ends a child at 30 minutes. */
const REGISTRY_IDLE_TTL_MS = 35 * 60 * 1000;

/** `agentId` is the agent whose call streams, so the target writes where that agent works. */
export type LiveFileWriteRequest = {
  agentId: string;
  filePath: string;
  content: string;
  overwrite: boolean;
};
export type LiveFileWriteTarget = (request: LiveFileWriteRequest) => Promise<{ created: boolean }>;
export type LiveFileWriteEvent =
  | 'preview-written'
  | 'preview-failed'
  | 'preview-skipped-existing'
  | 'preview-settled';

/** The part of an `ON_SUBAGENT_UPDATE` envelope this module reads. */
export type LiveFileWriteUpdate = {
  phase?: string;
  data?: unknown;
  subagentAgentId?: string;
  memberAgentId?: string;
};

export interface LiveFileWriter {
  observe(update: LiveFileWriteUpdate): void;
  /** Ends the previews of a call and waits for the one in flight; says if a preview created its file. */
  settle(toolCallId: string): Promise<{ createdByPreview: boolean }>;
}

type FieldValue = string | boolean | number | null;

/**
 * One top-level field of a JSON object whose text may stop anywhere. A string cut in the middle
 * gives what arrived, without an escape left unfinished; a key whose value has not started, or
 * whose name is cut, gives undefined. Values of other keys are skipped, nested ones included.
 */
export function readStreamedField(
  json: string,
  key: string,
): { value: FieldValue; complete: boolean } | undefined {
  let position = skipSpace(json, 0);
  if (json[position] !== '{') return undefined;
  position += 1;
  for (;;) {
    position = skipSpace(json, position);
    if (json[position] === ',') position = skipSpace(json, position + 1);
    if (json[position] !== '"') return undefined;
    const name = readString(json, position);
    if (!name.complete) return undefined;
    position = skipSpace(json, name.end);
    if (json[position] !== ':') return undefined;
    position = skipSpace(json, position + 1);
    if (position >= json.length) return undefined;
    if (name.value === key) return readValue(json, position);
    const end = skipValue(json, position);
    if (end === undefined) return undefined;
    position = end;
  }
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

/** The string starting at the quote at `start`; `end` is past its closing quote when complete. */
function readString(
  json: string,
  start: number,
): { value: string; complete: boolean; end: number } {
  let value = '';
  let position = start + 1;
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
  return { value, complete: false, end: json.length };
}

function readValue(
  json: string,
  position: number,
): { value: FieldValue; complete: boolean } | undefined {
  if (json[position] === '"') {
    const read = readString(json, position);
    return { value: read.value, complete: read.complete };
  }
  const literal = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s*[,}])/.exec(
    json.slice(position),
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
  name?: string;
  toolCallId?: string;
  agentId?: string;
  args: string;
  /** Content waiting for the write in flight to end. */
  pending?: LiveFileWriteRequest;
  lastWritten?: string;
  inFlight?: Promise<void>;
  closed: boolean;
  createdByPreview: boolean;
  /** The file existed and the call has not said `overwrite: true` yet. */
  existing: boolean;
};

type ToolCallDelta = { id?: string; name?: string; args?: unknown; index?: number };

export function createLiveFileWriter(options: {
  target: LiveFileWriteTarget;
  agentIds: readonly string[];
  log?: (event: LiveFileWriteEvent, detail?: Record<string, unknown>) => void;
}): LiveFileWriter {
  const agents = new Set(options.agentIds);
  const calls = new Map<string, CallState>();
  const callKeysById = new Map<string, string>();
  const log = options.log ?? (() => undefined);

  function call(key: string): CallState {
    let state = calls.get(key);
    if (state == null) {
      state = { args: '', closed: false, createdByPreview: false, existing: false };
      calls.set(key, state);
    }
    return state;
  }

  function identify(
    state: CallState,
    key: string,
    delta: { id?: string; name?: string },
    agentId?: string,
  ) {
    if (typeof delta.name === 'string' && delta.name !== '') state.name = delta.name;
    if (typeof delta.id === 'string' && delta.id !== '') {
      state.toolCallId = delta.id;
      callKeysById.set(delta.id, key);
    }
    if (agentId != null) state.agentId = agentId;
  }

  function startWrite(state: CallState): void {
    if (state.inFlight != null || state.pending == null || state.closed) return;
    // A file an earlier preview of this call created is the call's own: decided when the write
    // starts, since that preview may have ended while this content waited.
    const request = {
      ...state.pending,
      overwrite: state.pending.overwrite || state.createdByPreview,
    };
    state.pending = undefined;
    state.inFlight = options
      .target(request)
      .then((result) => {
        if (result.created) state.createdByPreview = true;
        state.lastWritten = request.content;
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
        state.closed = true;
        log('preview-failed', { toolCallId: state.toolCallId });
      })
      .finally(() => {
        state.inFlight = undefined;
        startWrite(state);
      });
  }

  function preview(state: CallState): void {
    if (state.closed || state.name !== STREAMED_TOOL_NAME) return;
    if (state.agentId == null || !agents.has(state.agentId)) return;
    const path = readStreamedField(state.args, 'path');
    if (path == null || !path.complete || typeof path.value !== 'string') return;
    const filePath = workspaceRelativePath(path.value);
    if (filePath == null) return;
    const content =
      readStreamedField(state.args, STREAMED_CONTENT_FIELD) ??
      readStreamedField(state.args, 'content');
    if (content == null || typeof content.value !== 'string') return;
    const overwrite = readStreamedField(state.args, 'overwrite')?.value === true;
    if (state.existing && !overwrite) return;
    const known = state.pending?.content ?? state.lastWritten;
    if (content.value === known || (content.value === '' && known == null)) return;
    state.pending = {
      agentId: state.agentId,
      filePath,
      content: content.value,
      overwrite: overwrite || state.createdByPreview,
    };
    startWrite(state);
  }

  return {
    observe(update) {
      const agentId = update.memberAgentId ?? update.subagentAgentId;
      const data = update.data as
        | {
            id?: string;
            stepDetails?: { tool_calls?: ToolCallDelta[] };
            delta?: { tool_calls?: ToolCallDelta[] };
          }
        | undefined;
      if (data == null || typeof data.id !== 'string') return;
      if (update.phase === 'run_step') {
        data.stepDetails?.tool_calls?.forEach((toolCall, position) => {
          const key = `${data.id}:${toolCall.index ?? position}`;
          identify(call(key), key, toolCall, agentId);
        });
        return;
      }
      if (update.phase !== 'run_step_delta') return;
      for (const [position, delta] of (data.delta?.tool_calls ?? []).entries()) {
        const key = `${data.id}:${delta.index ?? position}`;
        const state = call(key);
        identify(state, key, delta, agentId);
        if (typeof delta.args === 'string') state.args += delta.args;
        preview(state);
      }
    },
    async settle(toolCallId) {
      const key = callKeysById.get(toolCallId);
      const state = key == null ? undefined : calls.get(key);
      if (state == null) return { createdByPreview: false };
      state.closed = true;
      state.pending = undefined;
      while (state.inFlight != null) await state.inFlight;
      calls.delete(key!);
      callKeysById.delete(toolCallId);
      log('preview-settled', { toolCallId, createdByPreview: state.createdByPreview });
      return { createdByPreview: state.createdByPreview };
    },
  };
}

type Registered = { writer: LiveFileWriter; lastUsed: number };
const writersByRun = new Map<string, Registered>();
const writersByToolCall = new Map<string, LiveFileWriter>();

function dropIdleWriters(now: number): void {
  for (const [runId, registered] of writersByRun) {
    if (now - registered.lastUsed > REGISTRY_IDLE_TTL_MS) writersByRun.delete(runId);
  }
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
    registered.writer.observe(update);
    const data = update.data as
      | { delta?: { tool_calls?: ToolCallDelta[] }; stepDetails?: { tool_calls?: ToolCallDelta[] } }
      | undefined;
    for (const toolCall of [
      ...(data?.delta?.tool_calls ?? []),
      ...(data?.stepDetails?.tool_calls ?? []),
    ]) {
      if (typeof toolCall.id === 'string' && toolCall.id !== '')
        writersByToolCall.set(toolCall.id, registered.writer);
    }
  } catch (error) {
    logger.warn('[snotra:liveFileWrite] update ignored', { message: (error as Error)?.message });
  }
}

/** Before the real `create_file` of a call writes: see {@link LiveFileWriter.settle}. */
export async function settleLiveFileWrite(
  toolCallId: string | undefined,
): Promise<{ createdByPreview: boolean }> {
  if (toolCallId == null) return { createdByPreview: false };
  const writer = writersByToolCall.get(toolCallId);
  if (writer == null) return { createdByPreview: false };
  writersByToolCall.delete(toolCallId);
  return writer.settle(toolCallId);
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
