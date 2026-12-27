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
import type { TLiveFileWriteConfig } from 'librechat-data-provider';
import type { LCTool, LCToolRegistry } from '@librechat/agents';

/** The tool whose `content` argument streams into the file. */
const STREAMED_TOOL_NAME = 'create_file';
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
  subagentRunId?: string;
};

export interface LiveFileWriter {
  /** Folds one update; returns the ids of the `create_file` calls it follows in it. */
  observe(update: LiveFileWriteUpdate): string[];
  /** Ends the previews of a call and waits for the one in flight; says if a preview created its file. */
  settle(toolCallId: string): Promise<{ createdByPreview: boolean }>;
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
};

function createScan(): ArgumentScan {
  return { started: false, position: 0, fields: new Map() };
}

/** Reads as far as `json` allows from where `scan` stopped. */
function advanceScan(scan: ArgumentScan, json: string): void {
  if (!scan.started) {
    const position = skipSpace(json, scan.position);
    if (json[position] !== '{') return;
    scan.started = true;
    scan.position = position + 1;
  }
  for (;;) {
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
    const end = skipValue(json, position);
    if (end === undefined) return;
    const literal = readLiteral(json, position);
    if (literal != null) scan.fields.set(name.value, literal);
    scan.position = end;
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
  inFlight?: Promise<void>;
  closed: boolean;
  createdByPreview: boolean;
  /** The file existed and the call has not said `overwrite: true` yet. */
  existing: boolean;
};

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
  log?: (event: LiveFileWriteEvent, detail?: Record<string, unknown>) => void;
}): LiveFileWriter {
  const agents = new Set(options.agentIds);
  const calls = new Map<string, CallState>();
  const callKeysById = new Map<string, string>();
  /** Calls ended (settled, failed or of another tool): their later deltas are dropped. */
  const ignoredKeys = new Map<string, number>();
  /** Calls settled before this writer saw them. */
  const settledHere = new Map<string, number>();
  const log = options.log ?? (() => undefined);

  function forget(key: string, now: number): void {
    const state = calls.get(key);
    calls.delete(key);
    if (state?.toolCallId != null) callKeysById.delete(state.toolCallId);
    ignoredKeys.set(key, now);
  }

  function dropIdleCalls(now: number): void {
    for (const [key, state] of calls) {
      if (state.inFlight == null && now - state.lastUsed > LIVE_FILE_WRITE_IDLE_TTL_MS)
        forget(key, now);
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
    const otherTool = state.name != null && state.name !== STREAMED_TOOL_NAME;
    const otherAgent = state.agentId == null || !agents.has(state.agentId);
    const settled =
      state.toolCallId != null &&
      (settledHere.has(state.toolCallId) || settledToolCalls.has(state.toolCallId));
    if (otherTool || otherAgent || settled) {
      forget(key, now);
      return undefined;
    }
    return state;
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
        state.closed = true;
        log('preview-failed', { toolCallId: state.toolCallId });
      })
      .finally(() => {
        state.inFlight = undefined;
        startWrite(state);
      });
  }

  function preview(state: CallState): void {
    if (state.closed || state.name !== STREAMED_TOOL_NAME || state.agentId == null) return;
    advanceScan(state.scan, state.args);
    const { fields } = state.scan;
    const path = fields.get('path');
    if (path == null || !path.complete || typeof path.value !== 'string') return;
    const filePath = workspaceRelativePath(path.value);
    if (filePath == null) return;
    const content = fields.get(STREAMED_CONTENT_FIELD) ?? fields.get('content');
    if (content == null || typeof content.value !== 'string') return;
    const overwrite = fields.get('overwrite')?.value === true;
    if (state.existing && !overwrite) return;
    const known = state.pending?.content.length ?? state.lastWrittenLength;
    if (content.value.length === known || (content.value === '' && known == null)) return;
    state.pending = {
      agentId: state.agentId,
      ...(state.subagentRunId != null ? { subagentRunId: state.subagentRunId } : {}),
      filePath,
      content: content.value,
      overwrite: overwrite || state.createdByPreview,
    };
    startWrite(state);
  }

  return {
    observe(update) {
      const data = update.data as
        | {
            id?: string;
            stepDetails?: { tool_calls?: ToolCallDelta[] };
            delta?: { tool_calls?: ToolCallDelta[] };
          }
        | undefined;
      if (data == null || typeof data.id !== 'string') return [];
      const agentId = update.memberAgentId ?? update.subagentAgentId;
      if (agentId != null && !agents.has(agentId)) return [];
      const now = Date.now();
      dropIdleCalls(now);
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
      if (key == null || state == null) {
        settledHere.set(toolCallId, Date.now());
        return { createdByPreview: false };
      }
      state.closed = true;
      state.pending = undefined;
      while (state.inFlight != null) await state.inFlight;
      forget(key, Date.now());
      log('preview-settled', { toolCallId, createdByPreview: state.createdByPreview });
      return { createdByPreview: state.createdByPreview };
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
): Promise<{ createdByPreview: boolean }> {
  if (toolCallId == null) return { createdByPreview: false };
  const now = Date.now();
  dropIdleWriters(now);
  const registered = writersByToolCall.get(toolCallId);
  writersByToolCall.delete(toolCallId);
  if (registered == null) {
    settledToolCalls.set(toolCallId, now);
    return { createdByPreview: false };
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
