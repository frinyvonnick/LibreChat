import type { LiveFileWriteRequest } from './liveFileWrite';
import {
  createLiveFileWriter,
  streamedFileParameters,
  withStreamedFileContent,
  readStreamedField,
  registerLiveFileWriter,
  observeLiveFileWrite,
  settleLiveFileWrite,
  streamedFileToolSurface,
} from './liveFileWrite';
import { unknownFileToolArguments } from '~/agents/tools';

const CODER = 'agent_coder_leger';
const STEP = 'step_1';
const CALL = 'call_1';

/** The run steps and argument deltas the SDK forwards for one `create_file` call, cut in `pieces`. */
function createFileUpdates(
  args: string,
  pieces: number,
  agentId = CODER,
  step = STEP,
  callId = CALL,
) {
  const size = Math.ceil(args.length / pieces);
  const deltas = [];
  for (let start = 0; start < args.length; start += size) {
    deltas.push({
      phase: 'run_step_delta',
      subagentAgentId: agentId,
      data: {
        id: step,
        delta: {
          type: 'tool_calls',
          tool_calls: [
            start === 0
              ? { id: callId, name: 'create_file', args: args.slice(start, start + size), index: 0 }
              : { args: args.slice(start, start + size), index: 0 },
          ],
        },
      },
    });
  }
  return [
    {
      phase: 'run_step',
      subagentAgentId: agentId,
      data: {
        id: step,
        index: 0,
        stepDetails: {
          type: 'tool_calls',
          tool_calls: [{ id: callId, name: 'create_file', args: {} }],
        },
      },
    },
    ...deltas,
  ];
}

/** A target that records every write and answers like the attached workspace. */
function recordingTarget(existing: Set<string> = new Set()) {
  const writes: LiveFileWriteRequest[] = [];
  let release: (() => void) | undefined;
  let hold = false;
  const target = async (request: LiveFileWriteRequest) => {
    if (hold) await new Promise<void>((resolve) => (release = resolve));
    if (existing.has(request.filePath) && !request.overwrite) {
      throw Object.assign(new Error('exists'), {
        upstreamStatus: 409,
        upstreamCode: 'FILE_EXISTS',
      });
    }
    writes.push(request);
    const created = !existing.has(request.filePath);
    existing.add(request.filePath);
    return { created };
  };
  return {
    target,
    writes,
    holdWrites: () => (hold = true),
    releaseWrite: () => {
      hold = false;
      release?.();
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('readStreamedField', () => {
  it('reads a string field cut in the middle, without its unfinished escape', () => {
    expect(
      readStreamedField('{"path":"workspace/a.gd","content":"line\\n\\tna\\', 'content'),
    ).toEqual({
      value: 'line\n\tna',
      complete: false,
    });
  });

  it('reads a finished field and a boolean, in any key order', () => {
    const json = '{"overwrite": true, "content": "x = \\"1\\"\\u00e9", "path": "workspace/b.txt"}';
    expect(readStreamedField(json, 'content')).toEqual({ value: 'x = "1"é', complete: true });
    expect(readStreamedField(json, 'overwrite')).toEqual({ value: true, complete: true });
    expect(readStreamedField(json, 'path')).toEqual({ value: 'workspace/b.txt', complete: true });
  });

  it('knows nothing of a key that has not arrived, nor of a key cut in its name', () => {
    expect(readStreamedField('{"path":"workspace/a.gd","cont', 'content')).toBeUndefined();
    expect(readStreamedField('{"path":"workspace/a.gd"', 'overwrite')).toBeUndefined();
  });

  it('skips nested values of other keys', () => {
    const json = '{"title":{"a":["}","\\""]},"content":"ok"}';
    expect(readStreamedField(json, 'content')).toEqual({ value: 'ok', complete: true });
  });
});

describe('createLiveFileWriter', () => {
  const content = 'extends Node\n\nfunc _ready():\n\tprint("bonjour")\n';
  const args = JSON.stringify({ path: 'workspace/scripts/hello.gd', content });

  it('writes the file as the content streams, then the whole content', async () => {
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 6)) {
      writer.observe(update);
      await flush();
    }
    await writer.settle(CALL);
    expect(writes.length).toBeGreaterThan(2);
    expect(writes.every((write) => write.filePath === 'scripts/hello.gd')).toBe(true);
    const lengths = writes.map((write) => write.content.length);
    expect([...lengths].sort((a, b) => a - b)).toEqual(lengths);
    expect(writes[writes.length - 1]?.content).toBe(content);
    expect(content.startsWith(writes[0].content)).toBe(true);
  });

  it('keeps only the newest content while a write is in flight', async () => {
    const { target, writes, holdWrites, releaseWrite } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const updates = createFileUpdates(args, 8);
    writer.observe(updates[0]);
    writer.observe(updates[1]);
    writer.observe(updates[2]);
    await flush();
    holdWrites();
    for (const update of updates.slice(3)) writer.observe(update);
    await flush();
    releaseWrite();
    await writer.settle(CALL);
    // The writes that waited behind the held one collapsed into one; settle drops what still
    // waits, since the real call writes the whole content right after it.
    expect(writes.length).toBeLessThanOrEqual(3);
    expect(content.startsWith(writes[writes.length - 1]?.content ?? '')).toBe(true);
  });

  it('replaces the file its first preview created, with the content that came meanwhile', async () => {
    // Measured on the bench (27/12): the content that waited behind the write creating the file
    // went out without overwrite, met FILE_EXISTS, and stopped the previews of the call.
    const { target, writes, holdWrites, releaseWrite } = recordingTarget();
    const events: string[] = [];
    const writer = createLiveFileWriter({
      target,
      agentIds: [CODER],
      log: (event) => events.push(event),
    });
    const updates = createFileUpdates(args, 8);
    holdWrites();
    for (const update of updates.slice(0, 3)) writer.observe(update);
    await flush();
    for (const update of updates.slice(3)) writer.observe(update);
    releaseWrite();
    for (let turn = 0; turn < 5; turn += 1) await flush();
    expect(events).not.toContain('preview-skipped-existing');
    expect(writes[writes.length - 1]?.content).toBe(content);
  });

  it('tells the real call the file is its own, so it may replace it', async () => {
    const { target } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 4)) writer.observe(update);
    await expect(writer.settle(CALL)).resolves.toEqual({ createdByPreview: true });
    await expect(writer.settle('other_call')).resolves.toEqual({ createdByPreview: false });
  });

  it('never replaces a file that existed before, unless overwrite is already true', async () => {
    const existing = new Set(['scripts/hello.gd']);
    const { target, writes } = recordingTarget(existing);
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 6)) {
      writer.observe(update);
      await flush();
    }
    await expect(writer.settle(CALL)).resolves.toEqual({ createdByPreview: false });
    expect(writes).toEqual([]);

    const overwriting = JSON.stringify({
      path: 'workspace/scripts/hello.gd',
      overwrite: true,
      content,
    });
    const second = recordingTarget(new Set(['scripts/hello.gd']));
    const writer2 = createLiveFileWriter({ target: second.target, agentIds: [CODER] });
    for (const update of createFileUpdates(overwriting, 6)) {
      writer2.observe(update);
      await flush();
    }
    await writer2.settle(CALL);
    expect(second.writes.length).toBeGreaterThan(1);
    expect(second.writes.every((write) => write.overwrite)).toBe(true);
  });

  it('writes nothing for an agent it was not given, nor for a path outside the workspace', async () => {
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 4, 'agent_other')) writer.observe(update);
    for (const [index, path] of ['/etc/passwd', 'workspace/../x', 'workspace/'].entries()) {
      const outside = JSON.stringify({ path, content });
      for (const update of createFileUpdates(
        outside,
        4,
        CODER,
        `step_${index + 2}`,
        `call_${index + 2}`,
      )) {
        writer.observe(update);
      }
    }
    await flush();
    expect(writes).toEqual([]);
  });

  it('writes nothing after settle: a late delta never overwrites the real write', async () => {
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const updates = createFileUpdates(args, 6);
    for (const update of updates.slice(0, 3)) writer.observe(update);
    await writer.settle(CALL);
    const before = writes.length;
    for (const update of updates.slice(3)) writer.observe(update);
    await flush();
    expect(writes.length).toBe(before);
  });

  it('a failed write is logged and stops the preview of that call, never thrown', async () => {
    const logged: string[] = [];
    const writer = createLiveFileWriter({
      target: async () => {
        throw new Error('relay down');
      },
      agentIds: [CODER],
      log: (event) => logged.push(event),
    });
    for (const update of createFileUpdates(args, 4)) writer.observe(update);
    await expect(writer.settle(CALL)).resolves.toEqual({ createdByPreview: false });
    expect(logged).toContain('preview-failed');
  });
});

describe('registry', () => {
  it('routes a run updates to its writer, and a call settle to the writer that saw it', async () => {
    const { target, writes } = recordingTarget();
    registerLiveFileWriter('run_parent', createLiveFileWriter({ target, agentIds: [CODER] }));
    const args = JSON.stringify({ path: 'workspace/a.txt', content: 'abc' });
    for (const update of createFileUpdates(args, 3)) observeLiveFileWrite('run_parent', update);
    observeLiveFileWrite('run_unknown', createFileUpdates(args, 3)[1]);
    await expect(settleLiveFileWrite(CALL)).resolves.toEqual({ createdByPreview: true });
    expect(writes[writes.length - 1]?.content).toBe('abc');
    await expect(settleLiveFileWrite('never_seen')).resolves.toEqual({ createdByPreview: false });
  });
});

describe('streamedFileParameters', () => {
  it('names the content text, so a schema sorted by name puts overwrite and path before it', () => {
    // Measured on the bench (27/12): the Qwen4 template sorts the schema keys by name, and the
    // model writes the arguments in that order; content came before path and overwrite, so a file
    // was never previewed before its whole content had streamed.
    type Schema = { type: string; properties: Record<string, unknown>; required: string[] };
    const parameters = streamedFileParameters<Schema>({
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string', description: 'd' },
        overwrite: { type: 'boolean' },
      },
      required: ['path', 'content'],
    });
    // overwrite is required too: Qwen4 wrote an optional overwrite after the content (27/12).
    expect(parameters.required).toEqual(['overwrite', 'path', 'text']);
    expect(parameters.properties.text).toEqual({ type: 'string', description: 'd' });
    expect(parameters.properties).not.toHaveProperty('content');
    const sorted = Object.keys(parameters.properties).sort();
    expect(sorted.indexOf('path')).toBeLessThan(sorted.indexOf('text'));
    expect(sorted.indexOf('overwrite')).toBeLessThan(sorted.indexOf('text'));
  });

  it('leaves a schema without content as it is', () => {
    const edit = {
      type: 'object',
      properties: { path: {}, edits: {} },
      required: ['path', 'edits'],
    };
    expect(streamedFileParameters(edit)).toBe(edit);
  });
});

describe('withStreamedFileContent', () => {
  it('gives the real call its content from text, and keeps a content already given', () => {
    expect(withStreamedFileContent({ path: 'workspace/a.gd', text: 'x' })).toEqual({
      path: 'workspace/a.gd',
      text: 'x',
      content: 'x',
    });
    expect(withStreamedFileContent({ path: 'workspace/a.gd', content: 'y' })).toEqual({
      path: 'workspace/a.gd',
      content: 'y',
    });
  });
});

describe('createLiveFileWriter with text', () => {
  it('previews the text field the same way', async () => {
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const text = 'extends Node\n\nfunc _ready():\n\tpass\n';
    for (const update of createFileUpdates(JSON.stringify({ path: 'workspace/t.gd', text }), 4)) {
      writer.observe(update);
      await flush();
    }
    await writer.settle(CALL);
    expect(writes.length).toBeGreaterThan(1);
    expect(writes[writes.length - 1]?.content).toBe(text);
  });
});

describe('review of 27/12', () => {
  const content = 'extends Node\n\nfunc _ready():\n\tprint("bonjour")\n';
  const args = JSON.stringify({ path: 'workspace/scripts/hello.gd', content });

  afterEach(() => jest.useRealTimers());

  it('reads 80 KiB of streamed content in linear time', () => {
    const { target, holdWrites } = recordingTarget();
    holdWrites();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const big = JSON.stringify({ path: 'workspace/big.gd', text: 'x\\n'.repeat(27 * 1024) });
    const updates = createFileUpdates(big, Math.ceil(big.length / 4));
    const started = Date.now();
    for (const update of updates) writer.observe(update);
    // Re-reading the whole arguments at each delta took 4.3 s here.
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('follows no call of an agent it was not given, nor of another tool', () => {
    const { target } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const followed = [
      ...createFileUpdates(args, 3, 'agent_other', 'step_o', 'call_o'),
      ...createFileUpdates(args, 3, CODER, 'step_r', 'call_r').map((update) =>
        JSON.parse(JSON.stringify(update).replace(/create_file/g, 'read_file')),
      ),
    ].flatMap((update) => writer.observe(update));
    expect(followed).toEqual([]);
    expect(writer.observe(createFileUpdates(args, 3)[1])).toEqual([CALL]);
  });

  it('forgets a call left unsettled past the idle time', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const updates = createFileUpdates(args, 6);
    for (const update of updates.slice(0, 5)) {
      writer.observe(update);
      await flush();
    }
    const before = writes.length;
    expect(before).toBeGreaterThan(0);
    jest.setSystemTime(Date.now() + 36 * 60 * 1000);
    for (const update of updates.slice(3)) writer.observe(update);
    await flush();
    expect(writes.length).toBe(before);
  });

  it('writes nothing for a call the real create_file settled before its previews came', async () => {
    const { target, writes } = recordingTarget();
    registerLiveFileWriter('run_late', createLiveFileWriter({ target, agentIds: [CODER] }));
    await expect(settleLiveFileWrite('call_late')).resolves.toEqual({ createdByPreview: false });
    for (const update of createFileUpdates(args, 4, CODER, 'step_late', 'call_late')) {
      observeLiveFileWrite('run_late', update);
      await flush();
    }
    expect(writes).toEqual([]);
  });

  it('a stopped call that replaces a file keeps what it wrote (decision of 27/12)', async () => {
    // « Ce qui a déjà été écrit, ça reste » : no copy of the original is kept.
    const { target, writes } = recordingTarget(new Set(['scripts/hello.gd']));
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    const overwriting = JSON.stringify({
      overwrite: true,
      path: 'workspace/scripts/hello.gd',
      text: content,
    });
    const updates = createFileUpdates(overwriting, 6);
    for (const update of updates.slice(0, 6)) {
      writer.observe(update);
      await flush();
    }
    // The child stops here: no settle, no last delta.
    expect(writes.length).toBeGreaterThan(0);
    const kept = writes[writes.length - 1];
    expect(kept.overwrite).toBe(true);
    expect(content.startsWith(kept.content)).toBe(true);
    expect(kept.content.length).toBeLessThan(content.length);
  });

  it('carries the child run of the call, so the target writes where that child works', async () => {
    const { target, writes } = recordingTarget();
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 3)) {
      writer.observe({ ...update, subagentRunId: 'child_run_1' });
      await flush();
    }
    expect(writes[0]).toMatchObject({ agentId: CODER, subagentRunId: 'child_run_1' });
  });
});

describe('streamedFileToolSurface', () => {
  const createFile = {
    name: 'create_file',
    description: 'attached',
    parameters: {
      type: 'object',
      properties: { path: {}, content: {}, overwrite: {} },
      required: ['path', 'content'],
    },
  };
  const readFile = { name: 'read_file', parameters: { type: 'object', properties: {} } };

  it('renames content to text for a listed agent only, without touching the shared definition', () => {
    const surface = {
      toolDefinitions: [createFile, readFile],
      toolRegistry: new Map([
        ['create_file', createFile],
        ['read_file', readFile],
      ]),
    } as never;
    const listed = streamedFileToolSurface(CODER, { agentIds: [CODER] }, surface) as unknown as {
      toolDefinitions: (typeof createFile)[];
      toolRegistry: Map<string, typeof createFile>;
    };
    expect(Object.keys(listed.toolDefinitions[0].parameters.properties)).toEqual([
      'path',
      'overwrite',
      'text',
    ]);
    expect(listed.toolRegistry.get('create_file')?.parameters.required).toEqual([
      'overwrite',
      'path',
      'text',
    ]);
    expect(listed.toolDefinitions[1]).toBe(readFile);
    expect(createFile.parameters.required).toEqual(['path', 'content']);

    expect(streamedFileToolSurface('agent_other', { agentIds: [CODER] }, surface)).toBe(surface);
    expect(streamedFileToolSurface(CODER, undefined, surface)).toBe(surface);
  });
});

describe('the create_file arguments a listed agent sends', () => {
  it('are known to the file tool argument check, text included', () => {
    expect(unknownFileToolArguments('create_file', { path: 'workspace/a', text: 'x' })).toEqual([]);
    expect(unknownFileToolArguments('create_file', { path: 'workspace/a', texte: 'x' })).toEqual([
      'texte',
    ]);
  });
});
