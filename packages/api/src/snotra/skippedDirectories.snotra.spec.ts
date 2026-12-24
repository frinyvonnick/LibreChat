jest.mock('../agents/prewarm', () => ({
  markSandboxReady: jest.fn(),
}));

import type { ToolExecuteBatchRequest, ToolExecuteResult } from '@librechat/agents';
import type { CodeWorkspaceOperation } from 'librechat-data-provider';
import type { CodeExecutionContext } from '../agents/execution';
import type { ToolExecuteOptions } from '../agents/handlers';
import type { WorkspaceToolRequest } from '../code/workspace';
import { createToolExecuteHandler } from '../agents/handlers';
import { executeWorkspaceTool } from '../code/workspace';

/**
 * Snotra: un PC attaché saute, dans une liste ou une recherche, un dossier qu'un autre programme
 * garde ouvert (un terminal placé dedans), et le dit par le champ `skippedDirectories`. Le fork
 * valide ce champ comme le reste du résultat, et le modèle lit que le résultat est incomplet,
 * quel dossier manque, pourquoi, et quoi faire.
 */

const listRequest: WorkspaceToolRequest = {
  protocolVersion: 1,
  operation: 'list_files',
  workspaceId: 'primary',
  path: 'src',
};

const searchRequest: WorkspaceToolRequest = {
  protocolVersion: 1,
  operation: 'search_text',
  workspaceId: 'primary',
  query: 'ready',
  path: 'src',
};

function listResult(extra: Record<string, unknown>) {
  return {
    protocolVersion: 1,
    operation: 'list_files',
    workspaceId: 'primary',
    paths: ['src/app.ts'],
    truncated: false,
    ...extra,
  };
}

function searchResult(extra: Record<string, unknown>) {
  return {
    protocolVersion: 1,
    operation: 'search_text',
    workspaceId: 'primary',
    matches: [{ path: 'src/app.ts', line: 1, column: 1, text: 'ready' }],
    truncated: false,
    ...extra,
  };
}

function execute(request: WorkspaceToolRequest, body: unknown) {
  return executeWorkspaceTool({
    baseURL: 'https://code.example.com/v1',
    authHeaders: { Authorization: 'Bearer jwt' },
    request,
    fetchImpl: jest.fn().mockResolvedValue(Response.json(body)),
  });
}

const held = (path: string) => ({ path, reason: 'held_by_another_program' });

describe('the fork accepts skipped directories in list and search results', () => {
  test('keeps a valid skippedDirectories field in a listing and a search', async () => {
    await expect(
      execute(listRequest, listResult({ skippedDirectories: [held('src/deep')] })),
    ).resolves.toMatchObject({ paths: ['src/app.ts'], skippedDirectories: [held('src/deep')] });
    await expect(
      execute(searchRequest, searchResult({ skippedDirectories: [held('src/deep')] })),
    ).resolves.toMatchObject({ skippedDirectories: [held('src/deep')] });
  });

  test('still accepts a result without the field, as before', async () => {
    await expect(execute(listRequest, listResult({}))).resolves.not.toHaveProperty(
      'skippedDirectories',
    );
    await expect(execute(searchRequest, searchResult({}))).resolves.not.toHaveProperty(
      'skippedDirectories',
    );
  });

  test.each([
    ['an unknown reason', [{ path: 'src/deep', reason: 'permission_denied' }]],
    ['an extra key', [{ ...held('src/deep'), detail: 'terminal' }]],
    ['a path outside the requested folder', [held('other/deep')]],
    ['an absolute path', [held('C:/Users/someone')]],
    ['a parent traversal', [held('src/../..')]],
    ['a path with a newline', [held('src/deep\nworkspace/injected')]],
    ['a path too long', [held(`src/${'a'.repeat(5000)}`)]],
    ['a directory given twice', [held('src/deep'), held('src/deep')]],
    ['more than one hundred entries', Array.from({ length: 101 }, (_, n) => held(`src/d${n}`))],
    ['something other than a list', held('src/deep')],
    ['an entry that is not an object', ['src/deep']],
  ])('rejects a result whose skippedDirectories holds %s', async (_name, skippedDirectories) => {
    await expect(execute(listRequest, listResult({ skippedDirectories }))).rejects.toMatchObject({
      reason: 'invalid',
    });
    await expect(
      execute(searchRequest, searchResult({ skippedDirectories })),
    ).rejects.toMatchObject({ reason: 'invalid' });
  });

  test('rejects skippedDirectories on an operation that does not carry it', async () => {
    await expect(
      execute(
        {
          protocolVersion: 1,
          operation: 'read_file',
          workspaceId: 'primary',
          path: 'src/app.ts',
        },
        {
          protocolVersion: 1,
          operation: 'read_file',
          workspaceId: 'primary',
          path: 'src/app.ts',
          content: 'ready',
          startLine: 1,
          endLine: 1,
          truncated: false,
          skippedDirectories: [held('src/deep')],
        },
      ),
    ).rejects.toMatchObject({ reason: 'invalid' });
  });

  test('accepts a search marked truncated with no match, as when every file is refused', async () => {
    await expect(
      execute(searchRequest, searchResult({ matches: [], truncated: true })),
    ).resolves.toMatchObject({ matches: [], truncated: true });
  });
});

/** The upstream bound of a readable tool result, `MAX_READABLE_BYTES` in `agents/handlers.ts`. */
const MAX_READABLE_BYTES = 262_144;

const operations: CodeWorkspaceOperation[] = ['search_text', 'list_files'];

const codeExecutionContext: CodeExecutionContext = {
  baseUrl: 'https://code.example.com/v1',
  codeSessionKey: 'execute_code:stateful:attached',
  executionProfile: 'stateful',
  environmentType: 'attached',
  environmentId: 'personal-machine',
  codeWorkspace: { environmentId: 'personal-machine', workspaceId: 'project-a', operations },
  statefulSessions: true,
};

async function call(
  name: 'search_workspace' | 'list_workspace_files',
  serviceResult: Record<string, unknown>,
  req?: unknown,
): Promise<ToolExecuteResult> {
  const reply = jest.fn(async () => ({
    protocolVersion: 1 as const,
    workspaceId: 'project-a',
    ...serviceResult,
  }));
  const handler = createToolExecuteHandler({
    loadTools: jest.fn(async () => ({
      loadedTools: [],
      configurable: { req, codeEnvAvailable: true, codeExecutionContext },
    })) as ToolExecuteOptions['loadTools'],
    searchWorkspace: reply as unknown as ToolExecuteOptions['searchWorkspace'],
    listWorkspaceFiles: reply as unknown as ToolExecuteOptions['listWorkspaceFiles'],
  });
  const args = name === 'search_workspace' ? { query: 'ready' } : {};
  const [result] = await new Promise<ToolExecuteResult[]>((resolve, reject) => {
    handler.handle('on_tool_execute', {
      toolCalls: [{ id: `call_${name}`, name, args }],
      resolve,
      reject,
    } as ToolExecuteBatchRequest);
  });
  return result;
}

const listing = (paths: string[], extra: Record<string, unknown> = {}) => ({
  operation: 'list_files' as const,
  paths,
  truncated: false,
  ...extra,
});

const search = (
  matches: Array<{ path: string; line: number; column: number; text: string }>,
  extra: Record<string, unknown> = {},
) => ({ operation: 'search_text' as const, matches, truncated: false, ...extra });

describe('the model reads which directories a result skipped', () => {
  test('a listing names the skipped directory, the reason and what to do', async () => {
    const result = await call(
      'list_workspace_files',
      listing(['src/app.ts'], { skippedDirectories: [held('src/deep')] }),
    );
    expect(result.status).toBe('success');
    expect(result.content).toMatch(/^workspace\/src\/app\.ts\n/);
    expect(result.content).toContain('incomplete');
    expect(result.content).toContain('workspace/src/deep');
    expect(result.content).toContain('another program');
    expect(result.content).toContain('run the tool again');
  });

  test('an empty listing with skipped directories never reads as complete', async () => {
    const result = await call(
      'list_workspace_files',
      listing([], { skippedDirectories: [held('src')] }),
    );
    expect(result.status).toBe('success');
    expect(result.content).not.toContain('contains no discoverable files');
    expect(result.content).toContain('incomplete');
    expect(result.content).toContain('workspace/src');
  });

  test('a search names the skipped directory, and an empty one never reads as complete', async () => {
    const found = await call(
      'search_workspace',
      search([{ path: 'src/app.ts', line: 1, column: 1, text: 'ready' }], {
        skippedDirectories: [held('src/deep')],
      }),
    );
    expect(found.content).toMatch(/^workspace\/src\/app\.ts:1:1: ready\n/);
    expect(found.content).toContain('workspace/src/deep');
    expect(found.content).toContain('incomplete');

    const empty = await call('search_workspace', search([], { skippedDirectories: [held('src')] }));
    expect(empty.content).not.toMatch(/^No matches found\.$/m);
    expect(empty.content).toContain('incomplete');
    expect(empty.content).toContain('workspace/src');
  });

  test('a skip never passes for a truncated result', async () => {
    const listed = await call(
      'list_workspace_files',
      listing(['src/app.ts'], { skippedDirectories: [held('src/deep')] }),
    );
    expect(listed.content).toMatch(/^workspace\/src\/app\.ts\n\n\[result incomplete: /);
    expect(listed.content).not.toContain('truncated');
    expect(listed.content).not.toContain('after_path');

    const found = await call(
      'search_workspace',
      search([{ path: 'src/app.ts', line: 1, column: 1, text: 'ready' }], {
        skippedDirectories: [held('src/deep')],
      }),
    );
    expect(found.content).toMatch(/^workspace\/src\/app\.ts:1:1: ready\n\n\[result incomplete: /);
    expect(found.content).not.toContain('truncated');
  });

  test('an empty search marked truncated keeps saying so beside the skipped directories', async () => {
    const result = await call(
      'search_workspace',
      search([], { truncated: true, skippedDirectories: [held('src/deep')] }),
    );
    expect(result.content).toContain('[results truncated]');
    expect(result.content).toContain('incomplete');
    expect(result.content).toContain('workspace/src/deep');
  });

  test('a full result and the skipped directories notice fit together in the readable bound', async () => {
    const skippedDirectories = Array.from({ length: 100 }, (_, n) =>
      held(`src/${String(n).padStart(3, '0')}-${'d'.repeat(200)}`),
    );
    const listed = await call(
      'list_workspace_files',
      listing(
        Array.from(
          { length: 500 },
          (_, n) => `src/${String(n).padStart(3, '0')}-${'f'.repeat(600)}`,
        ),
        { skippedDirectories },
      ),
    );
    expect(listed.content).toContain('continue with after_path');
    expect(listed.content).toContain('100 directories');
    expect(Buffer.byteLength(String(listed.content), 'utf8')).toBeLessThanOrEqual(
      MAX_READABLE_BYTES,
    );

    const found = await call(
      'search_workspace',
      search(
        Array.from({ length: 200 }, (_, n) => ({
          path: `src/${n}.ts`,
          line: 1,
          column: 1,
          text: 'r'.repeat(2000),
        })),
        { skippedDirectories },
      ),
    );
    expect(found.content).toContain('[results truncated]');
    expect(found.content).toContain('100 directories');
    expect(Buffer.byteLength(String(found.content), 'utf8')).toBeLessThanOrEqual(
      MAX_READABLE_BYTES,
    );
  });

  test('the file-name filter also reads the skipped directory paths', async () => {
    const protectedValue = 'PROTECTED-SKIPPED-NAME';
    const req = {
      config: {
        filters: {
          files: {
            pii: {
              fields: ['name'],
              starterPatterns: [],
              customPatterns: [
                {
                  id: 'protected-skipped-name',
                  label: 'protected skipped name',
                  regex: protectedValue,
                },
              ],
            },
          },
        },
      },
    };
    const skippedDirectories = [held(`src/${protectedValue}`)];
    const listed = await call(
      'list_workspace_files',
      listing(['src/app.ts'], { skippedDirectories }),
      req,
    );
    expect(listed.status).toBe('error');
    expect(JSON.stringify(listed)).not.toContain(protectedValue);

    const found = await call(
      'search_workspace',
      search([{ path: 'src/app.ts', line: 1, column: 1, text: 'ready' }], { skippedDirectories }),
      req,
    );
    expect(found.status).toBe('error');
    expect(JSON.stringify(found)).not.toContain(protectedValue);
  });

  test('the notice stays bounded however many directories were skipped', async () => {
    const skippedDirectories = Array.from({ length: 100 }, (_, n) =>
      held(`src/${String(n).padStart(3, '0')}-${'d'.repeat(4000)}`),
    );
    const result = await call('list_workspace_files', listing([], { skippedDirectories }));
    expect(Buffer.byteLength(String(result.content), 'utf8')).toBeLessThan(16_384);
    expect(result.content).toContain('100 directories');
  });

  test('a result without skipped directories reads exactly as before', async () => {
    expect((await call('list_workspace_files', listing(['src/app.ts']))).content).toBe(
      'workspace/src/app.ts',
    );
    expect((await call('list_workspace_files', listing([]))).content).toBe(
      'The attached workspace contains no discoverable files in that path.',
    );
    expect((await call('search_workspace', search([]))).content).toBe('No matches found.');
  });
});
