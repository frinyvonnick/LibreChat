import { FileContext, FileSources } from 'librechat-data-provider';
import type { TFile } from 'librechat-data-provider';
import type { RunArtifact, RunFileActor, RunFileStore } from './manifest';
import { createRunFileManifest } from './manifest';

/**
 * Feature sister-copy-file: the copies an agent spawns of itself under one parent execution read
 * each other's publications, so a review copy reads what the production copy published. Nobody
 * else gains anything.
 */
describe('run file manifest, sister copies', () => {
  const input: TFile = {
    file_id: 'input',
    filename: 'input.pdf',
    type: 'application/pdf',
    user: 'user',
    tenantId: 'tenant',
    bytes: 12,
    embedded: false,
    filepath: '/private/input.pdf',
    object: 'file',
    usage: 0,
    source: FileSources.local,
  };

  function setup() {
    const saved: TFile[] = [];
    const store: RunFileStore<RunArtifact> = {
      list: async () => structuredClone(saved),
      publish: async ({ artifact, provenance }) => {
        const file: TFile = {
          ...input,
          file_id: `${provenance.executionId}-${artifact.id}`,
          filename: artifact.filename,
          conversationId: 'conversation',
          context: FileContext.run_artifact,
          metadata: { runFile: provenance },
        };
        saved.push(file);
        return structuredClone(file);
      },
    };
    const manifest = createRunFileManifest({
      scope: { userId: 'user', tenantId: 'tenant', conversationId: 'conversation', runId: 'run' },
      policy: { allowSiblingSharing: false, maxFiles: 20, ttlMs: 1000 },
      root: { id: 'parent', agentIds: ['lead'], allowedAgentIds: ['worker', 'reviewer', 'lead'] },
      inputFiles: [input],
      inputFileIds: new Set(['input']),
      createdAt: 0,
      now: () => 0,
      store,
    });
    const register = (
      id: string,
      parentId: string,
      parentAgentId: string,
      agentId: string,
      allowedAgentIds: string[] = [],
    ) => manifest.register({ id, parentId, parentAgentId, agentIds: [agentId], allowedAgentIds });
    const ids = async (actor: RunFileActor) =>
      (await manifest.getFiles(actor)).map((file) => file.file_id);
    const publish = async (actor: RunFileActor, filename: string) => {
      manifest.stage(actor, { id: filename, filename });
      return (await manifest.publish(actor, filename)).file_id;
    };
    return { manifest, register, ids, publish };
  }

  it('lets a self copy read what its sister copy published, and nobody else', async () => {
    const { register, ids, publish } = setup();
    register('child', 'parent', 'lead', 'worker');
    register('sibling', 'parent', 'lead', 'reviewer');
    register('copy-produce', 'parent', 'lead', 'lead');
    register('copy-review', 'parent', 'lead', 'lead');
    register('child-again', 'parent', 'lead', 'worker');
    const copyFile = await publish(
      { executionId: 'copy-produce', agentId: 'lead' },
      'depenses.xlsx',
    );
    const child = { executionId: 'child', agentId: 'worker' };
    const childFile = await publish(child, 'report.csv');

    expect(await ids({ executionId: 'copy-review', agentId: 'lead' })).toEqual(['input', copyFile]);
    expect(await ids({ executionId: 'sibling', agentId: 'reviewer' })).toEqual(['input']);
    expect(await ids({ executionId: 'child-again', agentId: 'worker' })).toEqual(['input']);
    expect(await ids(child)).toEqual(['input', childFile]);
  });

  it('keeps the copies of two calls of the same agent apart', async () => {
    const { register, ids, publish } = setup();
    // The lead calls the worker twice in one run; each call spawns a copy of itself.
    for (const id of ['call-1', 'call-2']) {
      register(id, 'parent', 'lead', 'worker', ['worker']);
      register(`${id}-copy`, id, 'worker', 'worker');
    }
    const copyFile = await publish({ executionId: 'call-1-copy', agentId: 'worker' }, 'a.xlsx');
    expect(await ids({ executionId: 'call-1', agentId: 'worker' })).toContain(copyFile);
    expect(await ids({ executionId: 'call-2-copy', agentId: 'worker' })).toEqual(['input']);

    // Two named calls of the worker by the lead are not copies of each other.
    const callFile = await publish({ executionId: 'call-1', agentId: 'worker' }, 'report.csv');
    expect(await ids({ executionId: 'call-2', agentId: 'worker' })).not.toContain(callFile);
  });

  it('refuses a named call that shares a parent with a copy of the same agent', async () => {
    const { manifest, register, ids, publish } = setup();
    // A team execution runs the worker and the lead: the worker spawns a copy of itself, the
    // lead calls the worker by name under the same parent execution.
    manifest.register({
      id: 'team',
      parentId: 'parent',
      parentAgentId: 'lead',
      agentIds: ['worker', 'lead'],
      allowedAgentIds: ['worker'],
    });
    register('team-copy', 'team', 'worker', 'worker');
    register('team-named', 'team', 'lead', 'worker');
    const copy = { executionId: 'team-copy', agentId: 'worker' };
    const named = { executionId: 'team-named', agentId: 'worker' };
    const copyFile = await publish(copy, 'depenses.xlsx');
    expect(await ids(named)).not.toContain(copyFile);
    // Nor does the copy read what the named call published.
    const namedFile = await publish(named, 'report.csv');
    expect(await ids(copy)).not.toContain(namedFile);
  });
});
