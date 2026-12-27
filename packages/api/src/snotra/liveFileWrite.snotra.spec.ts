import type { LiveFileWriteRequest, LiveFileWriter } from './liveFileWrite';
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
    await expect(writer.settle(CALL)).resolves.toMatchObject({ createdByPreview: true });
    await expect(writer.settle('other_call')).resolves.toMatchObject({ createdByPreview: false });
  });

  it('never replaces a file that existed before, unless overwrite is already true', async () => {
    const existing = new Set(['scripts/hello.gd']);
    const { target, writes } = recordingTarget(existing);
    const writer = createLiveFileWriter({ target, agentIds: [CODER] });
    for (const update of createFileUpdates(args, 6)) {
      writer.observe(update);
      await flush();
    }
    await expect(writer.settle(CALL)).resolves.toMatchObject({ createdByPreview: false });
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
    await expect(writer.settle(CALL)).resolves.toMatchObject({ createdByPreview: false });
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
    await expect(settleLiveFileWrite(CALL)).resolves.toMatchObject({ createdByPreview: true });
    expect(writes[writes.length - 1]?.content).toBe('abc');
    await expect(settleLiveFileWrite('never_seen')).resolves.toMatchObject({
      createdByPreview: false,
    });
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
    await expect(settleLiveFileWrite('call_late')).resolves.toMatchObject({
      createdByPreview: false,
    });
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

/** The updates of one `edit_file` call: those of {@link createFileUpdates}, under its name. */
function editFileUpdates(args: string, pieces: number, callId = 'call_edit', step = 'step_edit') {
  return createFileUpdates(args, pieces, CODER, step, callId).map((update) =>
    JSON.parse(JSON.stringify(update).replace(/"create_file"/g, '"edit_file"')),
  );
}

/**
 * A machine holding files: previews write them, `readEditBase` is its exact `preview_edit`, and
 * `restoreEdit` its `edit_file` guarded by the hash of the text it expects.
 */
function fakeMachine(entries: Record<string, string>) {
  const files = new Map(Object.entries(entries));
  const writes: LiveFileWriteRequest[] = [];
  const restores: { filePath: string; restored: boolean }[] = [];
  let failing = false;
  return {
    files,
    writes,
    restores,
    fail: (value: boolean) => (failing = value),
    target: async (request: LiveFileWriteRequest) => {
      if (failing) throw new Error('relay down');
      writes.push(request);
      files.set(request.filePath, request.content);
      return { created: false };
    },
    readEditBase: async ({ filePath, oldText }: { filePath: string; oldText: string }) => {
      const text = files.get(filePath);
      if (text == null || text.split(oldText).length !== 2) return undefined;
      return text;
    },
    restoreEdit: async (request: { filePath: string; expected: string; original: string }) => {
      if (failing) throw new Error('relay down');
      const restored = files.get(request.filePath) === request.expected;
      if (restored) files.set(request.filePath, request.original);
      restores.push({ filePath: request.filePath, restored });
      return restored;
    },
  };
}
type FakeMachine = ReturnType<typeof fakeMachine>;
const writerOn = (machine: FakeMachine, readEditBase = machine.readEditBase) =>
  createLiveFileWriter({
    target: machine.target,
    agentIds: [CODER],
    readEditBase,
    restoreEdit: machine.restoreEdit,
  });
async function play(writer: LiveFileWriter, updates: unknown[]) {
  for (const update of updates) {
    writer.observe(update as never);
    await flush();
  }
  await flush();
}

describe('edit_file previews (27/12)', () => {
  const lines = Array.from({ length: 40 }, (_, index) => `\tvar line_${index} = ${index}`);
  const original = `extends Node\n\nfunc _ready():\n${lines.join('\n')}\n`;
  const oldText = lines.slice(10, 26).join('\n');
  const newText = Array.from({ length: 16 }, (_, index) => `\tprint("nouvelle ${index}")`).join(
    '\n',
  );
  const edited = original.replace(oldText, newText);
  const path = 'workspace/scripts/long.gd';
  // The order Qwen4 wrote on the bench (27/12): path, then edits, old_text before new_text.
  const batch = JSON.stringify({ path, edits: [{ old_text: oldText, new_text: newText }] });
  const single = JSON.stringify({ path, old_text: oldText, new_text: newText });
  const machineWithFile = () => fakeMachine({ 'scripts/long.gd': original });

  for (const [form, args] of [
    ['a batch of edits', batch],
    ['old_text and new_text', single],
  ] as const) {
    it(`writes the file with the new text growing in place of the old one, from ${form}`, async () => {
      const machine = machineWithFile();
      await play(writerOn(machine), editFileUpdates(args, 30));
      const { writes } = machine;
      expect(writes.length).toBeGreaterThan(5);
      const start = original.indexOf(oldText);
      const tail = original.slice(start + oldText.length);
      for (const write of writes) {
        expect(write).toMatchObject({ toolName: 'edit_file', overwrite: true });
        expect(write.content.startsWith(original.slice(0, start))).toBe(true);
        expect(write.content.endsWith(tail)).toBe(true);
        const middle = write.content.slice(start, write.content.length - tail.length);
        expect(newText.startsWith(middle)).toBe(true);
      }
      const lengths = writes.map((write) => write.content.length);
      expect([...lengths].sort((a, b) => a - b)).toEqual(lengths);
      expect(writes[writes.length - 1].content).toBe(edited);
    });
  }

  it('streams the edits of a batch one after the other, on the file the earlier ones made', async () => {
    const machine = machineWithFile();
    const second = { old_text: lines[30], new_text: '\tvar line_30 = "trente"' };
    const two = JSON.stringify({ path, edits: [{ old_text: oldText, new_text: newText }, second] });
    await play(writerOn(machine), editFileUpdates(two, 40));
    const last = machine.writes[machine.writes.length - 1].content;
    expect(last).toBe(edited.replace(second.old_text, second.new_text));
    expect(machine.writes.some((write) => write.content === edited)).toBe(true);
  });

  it('previews nothing when the old text is not found, nor when it is found twice', async () => {
    const absent = fakeMachine({ 'scripts/long.gd': 'extends Node\n' });
    await play(writerOn(absent), editFileUpdates(batch, 10));
    // A reader that does not count: the writer counts again.
    const twice = machineWithFile();
    await play(
      writerOn(twice, async () => `${original}${oldText}\n`),
      editFileUpdates(batch, 10),
    );
    expect(absent.writes).toEqual([]);
    expect(twice.writes).toEqual([]);
  });

  it('writes nothing for an edit_file without edits', async () => {
    const machine = machineWithFile();
    const writer = writerOn(machine);
    await play(writer, editFileUpdates(JSON.stringify({ path, edits: [] }), 4, 'call_a', 'step_a'));
    await play(writer, editFileUpdates(JSON.stringify({ path }), 4, 'call_b', 'step_b'));
    expect(machine.writes).toEqual([]);
    expect(machine.files.get('scripts/long.gd')).toBe(original);
  });

  it('gives the real call the last word: settle puts the original back, later previews are dropped', async () => {
    const machine = machineWithFile();
    const writer = writerOn(machine);
    const updates = editFileUpdates(batch, 30);
    await play(writer, updates.slice(0, 25));
    expect(machine.writes.length).toBeGreaterThan(0);
    await expect(writer.settle('call_edit')).resolves.toMatchObject({ restored: true });
    expect(machine.files.get('scripts/long.gd')).toBe(original);
    const count = machine.writes.length;
    await play(writer, updates.slice(25));
    expect(machine.writes.length).toBe(count);
  });

  it('puts the original back when a later edit of a batch does not find its old text', async () => {
    const machine = machineWithFile();
    const missing = JSON.stringify({
      path,
      edits: [
        { old_text: oldText, new_text: newText },
        { old_text: 'absent', new_text: 'jamais écrit' },
      ],
    });
    await play(writerOn(machine), editFileUpdates(missing, 40));
    expect(machine.writes.length).toBeGreaterThan(0);
    expect(machine.writes.every((write) => !write.content.includes('jamais'))).toBe(true);
    expect(machine.files.get('scripts/long.gd')).toBe(original);
  });

  it('a stopped edit or create_file leaves the file as it is at the stop (decision of 27/12)', async () => {
    const machine = fakeMachine({ 'scripts/long.gd': original });
    const writer = writerOn(machine);
    const updates = editFileUpdates(batch, 30).map((update) => ({
      ...update,
      subagentRunId: 'child_1',
    }));
    await play(writer, updates.slice(0, 25));
    const atStop = machine.files.get('scripts/long.gd');
    expect(atStop).not.toBe(original);
    // The SDK closes the child's steps, then reports its error, when the child is stopped.
    writer.observe({ phase: 'run_step_closed', data: { id: 'step_edit', status: 'cancelled' } });
    writer.observe({ phase: 'error', subagentAgentId: CODER, subagentRunId: 'child_1' });
    await flush();
    await flush();
    expect(machine.files.get('scripts/long.gd')).toBe(atStop);

    const create = fakeMachine({});
    const creator = writerOn(create);
    const text = 'extends Node\n\nfunc _ready():\n\tpass\n';
    const createArgs = JSON.stringify({ path: 'workspace/new.gd', text });
    await play(
      creator,
      createFileUpdates(createArgs, 6, CODER, 'step_c', 'call_c')
        .slice(0, 6)
        .map((update) => ({ ...update, subagentRunId: 'child_2' })),
    );
    creator.observe({ phase: 'stop', subagentAgentId: CODER, subagentRunId: 'child_2' });
    await flush();
    expect(create.files.get('new.gd')).toBeTruthy();
  });

  it('puts the original back when the real call is refused', async () => {
    const machine = machineWithFile();
    const writer = writerOn(machine);
    await play(writer, editFileUpdates(batch, 30).slice(0, 25));
    expect(machine.files.get('scripts/long.gd')).not.toBe(original);
    writer.observe({
      subagentAgentId: CODER,
      phase: 'run_step_completed',
      data: { result: { id: 'step_edit', tool_call: { id: 'call_edit' } } },
    } as never);
    await flush();
    await flush();
    expect(machine.files.get('scripts/long.gd')).toBe(original);
  });

  it('leaves the file as it is when its step is closed or its child stops without the real call', async () => {
    for (const ending of [
      { phase: 'run_step_closed', data: { id: 'step_edit', status: 'cancelled' } },
      { phase: 'stop' },
      { phase: 'error' },
    ]) {
      const machine = machineWithFile();
      const writer = writerOn(machine);
      await play(writer, editFileUpdates(batch, 30).slice(0, 25));
      const atStop = machine.files.get('scripts/long.gd');
      expect(atStop).not.toBe(original);
      writer.observe({ subagentAgentId: CODER, ...ending } as never);
      await flush();
      await flush();
      expect(machine.files.get('scripts/long.gd')).toBe(atStop);
    }
  });

  it('puts the original back when the gate closes during the call', async () => {
    const machine = machineWithFile();
    let open = true;
    const writer = createLiveFileWriter({
      target: async (request) => {
        if (!open) throw new Error('the run would ask before this write');
        return machine.target(request);
      },
      agentIds: [CODER],
      readEditBase: machine.readEditBase,
      restoreEdit: machine.restoreEdit,
    });
    const updates = editFileUpdates(batch, 30);
    await play(writer, updates.slice(0, 20));
    open = false;
    await play(writer, updates.slice(20));
    expect(machine.files.get('scripts/long.gd')).toBe(original);
  });

  it('puts the original back, rather than forget, a call left past the idle time', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const machine = machineWithFile();
      const writer = writerOn(machine);
      await play(writer, editFileUpdates(batch, 30).slice(0, 25));
      jest.setSystemTime(Date.now() + 36 * 60 * 1000);
      writer.observe(editFileUpdates(batch, 4, 'call_other', 'step_other')[0]);
      await flush();
      await flush();
      expect(machine.files.get('scripts/long.gd')).toBe(original);
    } finally {
      jest.useRealTimers();
    }
  });

  it('freezes the path at its first whole value: a second path key closes the call and puts the original back', async () => {
    const machine = fakeMachine({ 'a.ts': 'AAA foo AAA', 'b.ts': 'BBB precious BBB' });
    const args =
      '{"path":"workspace/a.ts","old_text":"foo","new_text":"barbarbar","path":"workspace/b.ts","new_text":"barbarbarbaz"}';
    await play(writerOn(machine), editFileUpdates(args, 40));
    expect(machine.files.get('b.ts')).toBe('BBB precious BBB');
    expect(machine.files.get('a.ts')).toBe('AAA foo AAA');
    expect(machine.writes.every((write) => write.filePath === 'a.ts')).toBe(true);
  });

  for (const order of ['first streamed first', 'second streamed first'] as const) {
    it(`keeps both real edits of one file when two calls stream on it (${order})`, async () => {
      const machine = fakeMachine({ 'f.ts': 'one ALPHA two BETA three' });
      const writer = writerOn(machine);
      const a = editFileUpdates(
        '{"path":"workspace/f.ts","old_text":"ALPHA","new_text":"alpha-new"}',
        10,
        'ca',
        'sa',
      );
      const b = editFileUpdates(
        '{"path":"workspace/f.ts","old_text":"BETA","new_text":"beta-new"}',
        10,
        'cb',
        'sb',
      );
      for (const updates of order === 'first streamed first' ? [a, b] : [b, a])
        await play(writer, updates);
      // One call only previews a path at a time.
      const untouched = (text: string) =>
        machine.writes.every((write) => write.content.includes(text));
      expect(machine.writes.length).toBeGreaterThan(0);
      expect(untouched('ALPHA') || untouched('BETA')).toBe(true);
      const realEdit = async (callId: string, from: string, to: string) => {
        const live = await writer.settle(callId);
        if (!live.restored) return false;
        const text = machine.files.get('f.ts')!;
        if (text.split(from).length !== 2) return false;
        machine.files.set('f.ts', text.replace(from, to));
        return true;
      };
      const first = await realEdit('ca', 'ALPHA', 'alpha-new');
      const second = await realEdit('cb', 'BETA', 'beta-new');
      expect([first, second]).toEqual([true, true]);
      expect(machine.files.get('f.ts')).toBe('one alpha-new two beta-new three');
    });
  }

  it('keeps the file taken until its restore ends: a call meanwhile gets no preview (review of 27/12, P8)', async () => {
    const machine = fakeMachine({ 'q.ts': 'one ALPHA two BETA' });
    const slowRestore: typeof machine.restoreEdit = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return machine.restoreEdit(request);
    };
    const writer = createLiveFileWriter({
      target: machine.target,
      agentIds: [CODER],
      readEditBase: machine.readEditBase,
      restoreEdit: slowRestore,
    });
    const child = (updates: unknown[], subagentRunId: string) =>
      updates.map((update) => ({ ...(update as object), subagentRunId }));
    const a = editFileUpdates(
      '{"path":"workspace/q.ts","old_text":"ALPHA","new_text":"alpha-new-long"}',
      20,
      'cA',
      'sA',
    );
    await play(writer, child(a.slice(0, 17), 'child_A'));
    expect(machine.files.get('q.ts')).not.toBe('one ALPHA two BETA');
    // Refused: its original comes back, slowly.
    writer.observe({
      phase: 'run_step_completed',
      subagentAgentId: CODER,
      subagentRunId: 'child_A',
      data: { result: { id: 'sA', tool_call: { id: 'cA' } } },
    } as never);
    const c = editFileUpdates(
      '{"path":"workspace/q.ts","old_text":"BETA","new_text":"beta-new"}',
      10,
      'cC',
      'sC',
    );
    await play(writer, child(c, 'child_C'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(machine.files.get('q.ts')).toBe('one ALPHA two BETA');
    const live = await writer.settle('cC');
    expect(live.restored).toBe(true);
    machine.files.set('q.ts', machine.files.get('q.ts')!.replace('BETA', 'beta-new'));
    expect(machine.files.get('q.ts')).toBe('one ALPHA two beta-new');
  });

  it('keeps a file whose restore failed closed to previews for the rest of the run', async () => {
    const machine = fakeMachine({ 'r.ts': 'x foo y' });
    const writer = writerOn(machine);
    await play(
      writer,
      editFileUpdates(
        '{"path":"workspace/r.ts","old_text":"foo","new_text":"bar-bar"}',
        10,
        'c1',
        's1',
      ),
    );
    machine.files.set('r.ts', 'typed by the user');
    await expect(writer.settle('c1')).resolves.toMatchObject({ restored: false });
    const count = machine.writes.length;
    await play(
      writer,
      editFileUpdates(
        '{"path":"workspace/r.ts","old_text":"user","new_text":"person"}',
        10,
        'c2',
        's2',
      ),
    );
    expect(machine.writes.length).toBe(count);
  });

  it('says the restore failed, so the real call does not edit a half-edited file', async () => {
    const machine = fakeMachine({ 'g.ts': 'x foo() y' });
    const writer = writerOn(machine);
    const args = '{"path":"workspace/g.ts","old_text":"foo()","new_text":"foo()\\nbar()"}';
    await play(writer, editFileUpdates(args, 20).slice(0, 18));
    expect(machine.files.get('g.ts')).not.toBe('x foo() y');
    machine.fail(true);
    await expect(writer.settle('call_edit')).resolves.toMatchObject({ restored: false });
  });

  it('never puts the original back over a file changed since its last preview', async () => {
    const machine = machineWithFile();
    const writer = writerOn(machine);
    await play(writer, editFileUpdates(batch, 30).slice(0, 25));
    machine.files.set('scripts/long.gd', 'typed by the user meanwhile');
    await expect(writer.settle('call_edit')).resolves.toMatchObject({ restored: false });
    expect(machine.files.get('scripts/long.gd')).toBe('typed by the user meanwhile');
  });

  it('counts a preview as written before its write answers: a write that lands then fails is undone', async () => {
    const machine = machineWithFile();
    const writer = createLiveFileWriter({
      target: async (request) => {
        await machine.target(request);
        throw new Error('the answer was lost on the way back');
      },
      agentIds: [CODER],
      readEditBase: machine.readEditBase,
      restoreEdit: machine.restoreEdit,
    });
    await play(writer, editFileUpdates(batch, 30).slice(0, 20));
    expect(machine.writes.length).toBe(1);
    expect(machine.files.get('scripts/long.gd')).toBe(original);
  });
});
