jest.mock('./prewarm', () => ({
  markSandboxReady: jest.fn(),
}));

import type { ToolExecuteBatchRequest, ToolExecuteResult } from '@librechat/agents';
import type { CodeWorkspaceOperation } from 'librechat-data-provider';
import type { CodeExecutionContext } from './execution';
import type { ToolExecuteOptions } from './handlers';
import { createToolExecuteHandler } from './handlers';

/**
 * Snotra: la recherche et la liste de l'environnement de code acceptent le chemin `workspace/…`
 * que les outils de fichier exigent et que leurs propres résultats affichent. Un modèle qui
 * reprend `workspace/src` d'un résultat doit obtenir la même chose qu'avec `src`, et `workspace`
 * seul vise la racine, sans chemin envoyé au service.
 */
const operations: CodeWorkspaceOperation[] = ['read_file', 'search_text', 'list_files'];

const codeExecutionContext: CodeExecutionContext = {
  baseUrl: 'https://code.example.com/v1',
  codeSessionKey: 'execute_code:stateful:attached',
  executionProfile: 'stateful',
  environmentType: 'attached',
  environmentId: 'personal-machine',
  codeWorkspace: { environmentId: 'personal-machine', workspaceId: 'project-a', operations },
  statefulSessions: true,
};

/** Un faux service qui ne connaît que des chemins relatifs, comme le vrai : un `workspace/` en tête est introuvable. */
const files = ['src/app.ts', 'src/worker.ts', 'README.md'];

function underPath(path: string | undefined): string[] {
  if (path == null) return files;
  if (path.startsWith('workspace')) {
    throw Object.assign(new Error('NOT_FOUND'), { status: 422 });
  }
  return files.filter((file) => file.startsWith(`${path}/`));
}

/** La pagination du faux service : seuls les chemins après `after_path`, relatif lui aussi. */
function afterPath(paths: string[], after: string | undefined): string[] {
  if (after == null) return paths;
  if (after.startsWith('workspace')) {
    throw Object.assign(new Error('NOT_FOUND'), { status: 422 });
  }
  return paths.filter((path) => path > after);
}

function makeHandler() {
  const searchWorkspace = jest.fn(async (request: { path?: string }) => ({
    protocolVersion: 1 as const,
    operation: 'search_text' as const,
    workspaceId: 'project-a',
    matches: underPath(request.path).map((path) => ({ path, line: 1, column: 1, text: 'ready' })),
    truncated: false,
  }));
  const listWorkspaceFiles = jest.fn(async (request: { path?: string; after_path?: string }) => ({
    protocolVersion: 1 as const,
    operation: 'list_files' as const,
    workspaceId: 'project-a',
    paths: afterPath(underPath(request.path), request.after_path),
    truncated: false,
  }));
  const loadTools: ToolExecuteOptions['loadTools'] = jest.fn(async () => ({
    loadedTools: [],
    configurable: { codeEnvAvailable: true, codeExecutionContext },
  }));
  const handler = createToolExecuteHandler({
    loadTools,
    searchWorkspace: searchWorkspace as unknown as ToolExecuteOptions['searchWorkspace'],
    listWorkspaceFiles: listWorkspaceFiles as unknown as ToolExecuteOptions['listWorkspaceFiles'],
  });
  return { handler, searchWorkspace, listWorkspaceFiles };
}

async function call(name: string, args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const { handler } = makeHandler();
  const [result] = await new Promise<ToolExecuteResult[]>((resolve, reject) => {
    handler.handle('on_tool_execute', {
      toolCalls: [{ id: `call_${name}`, name, args }],
      resolve,
      reject,
    } as ToolExecuteBatchRequest);
  });
  return result;
}

describe('workspace search and listing accept the workspace/ prefix of file tools', () => {
  test('search in workspace/src gives what search in src gives', async () => {
    const plain = await call('search_workspace', { query: 'ready', path: 'src' });
    const prefixed = await call('search_workspace', { query: 'ready', path: 'workspace/src' });
    expect(plain).toMatchObject({ status: 'success' });
    expect(prefixed).toEqual(
      expect.objectContaining({ status: plain.status, content: plain.content }),
    );
  });

  test('listing workspace/src gives what listing src gives', async () => {
    const plain = await call('list_workspace_files', { path: 'src' });
    const prefixed = await call('list_workspace_files', { path: 'workspace/src' });
    expect(plain).toMatchObject({
      status: 'success',
      content: 'workspace/src/app.ts\nworkspace/src/worker.ts',
    });
    expect(prefixed).toEqual(
      expect.objectContaining({ status: plain.status, content: plain.content }),
    );
  });

  test('listing after workspace/src/app.ts continues as after src/app.ts', async () => {
    const plain = await call('list_workspace_files', { path: 'src', after_path: 'src/app.ts' });
    const prefixed = await call('list_workspace_files', {
      path: 'workspace/src',
      after_path: 'workspace/src/app.ts',
    });
    expect(plain).toMatchObject({ status: 'success', content: 'workspace/src/worker.ts' });
    expect(prefixed).toEqual(
      expect.objectContaining({ status: plain.status, content: plain.content }),
    );
  });

  test('workspace alone, or workspace/, lists and searches the root', async () => {
    const root = await call('list_workspace_files', {});
    for (const path of ['workspace', 'workspace/']) {
      expect(await call('list_workspace_files', { path })).toEqual(
        expect.objectContaining({ status: 'success', content: root.content }),
      );
      expect(await call('search_workspace', { query: 'ready', path })).toMatchObject({
        status: 'success',
        content: files.map((file) => `workspace/${file}:1:1: ready`).join('\n'),
      });
    }
  });
});
