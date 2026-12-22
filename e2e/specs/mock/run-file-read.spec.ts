import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { ContentTypes, FileContext } from 'librechat-data-provider';
import type { TFile, TMessage } from 'librechat-data-provider';
import type { Page } from '@playwright/test';
import type { AgentDetail } from './agents.helpers';
import { cleanupAgent, openAgentBuilder, uniqueAgentName } from './agents.helpers';
import {
  CODE_API_BASE,
  MOCK_ENDPOINTS,
  fetchJson,
  uniqueName,
  sendMessage,
  messagesView,
  requestJson,
  getAccessToken,
} from './helpers';

/**
 * Fork (snotra) read-run-file: `read_run_file` lets a parent read a file its sub-agent published, without
 * writing anything. The fake model scripts the child (write, list, publish) and the parent (one
 * read by id, one by an unknown id, one by the id of another conversation's file).
 */

type Kind = 'formula' | 'literal' | 'csv';
type GenerationStart = { conversationId: string };
type ReadReport = { publishedId: string; read: string; unknown: string; foreign: string | null };
type Cell = { address: string; value: string; formula?: string };

const prompt = (kind: Kind, childId: string, label: string, foreignId?: string) =>
  `E2E_RUN_FILE_READ:${JSON.stringify({ kind, childId, label, foreignId })}`;

async function createAgents(page: Page) {
  const token = await getAccessToken(page);
  const create = (name: string, fields: Pick<AgentDetail, 'tools' | 'subagents'>) =>
    requestJson<AgentDetail>(page, {
      path: '/api/agents',
      token,
      method: 'POST',
      body: {
        name,
        instructions: 'Follow the read test request exactly.',
        provider: MOCK_ENDPOINTS[1].label,
        model: MOCK_ENDPOINTS[1].model,
        ...fields,
      },
    });
  const child = await create(uniqueAgentName('E2E Read Run File Child'), {
    tools: ['execute_code'],
  });
  const parent = await create(uniqueAgentName('E2E Read Run File Parent'), {
    tools: [],
    subagents: { enabled: true, allowSelf: false, shareFiles: true, agent_ids: [child.id] },
  });
  return { parent, child };
}

async function selectAgent(page: Page, name: string) {
  const form = await openAgentBuilder(page);
  await form.getByRole('combobox', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name }).click();
  await expect(form.getByLabel('Agent name')).toHaveValue(name);
  await form.getByRole('button', { name: 'Select Agent' }).click();
}

function messageText(message: TMessage): string {
  const parts = (message.content ?? []).flatMap((part) =>
    part?.type === ContentTypes.TEXT && typeof part.text === 'string' ? [part.text] : [],
  );
  return [message.text ?? '', ...parts].join('\n');
}

/** Runs one scenario in a new conversation and returns the parent's report. */
async function runScenario(
  page: Page,
  parentName: string,
  childId: string,
  kind: Kind,
  foreignId?: string,
): Promise<{ conversationId: string; label: string; report: ReadReport }> {
  const label = uniqueName(`read-${kind}`);
  await page.goto('/c/new');
  await selectAgent(page, parentName);
  const admission = await sendMessage(page, prompt(kind, childId, label, foreignId));
  const { conversationId } = (await admission.json()) as GenerationStart;
  const prefix = `E2E read result ${label} `;
  await expect(messagesView(page)).toContainText(prefix, { timeout: 60_000 });
  const token = await getAccessToken(page);
  let report: ReadReport | undefined;
  await expect
    .poll(async () => {
      const messages = await fetchJson<TMessage[]>(
        page,
        `/api/messages/${encodeURIComponent(conversationId)}`,
        token,
      );
      const text = messages
        .filter((message) => message.isCreatedByUser === false && message.unfinished === false)
        .map(messageText)
        .find((candidate) => candidate.includes(prefix));
      const line = text?.split('\n').find((candidate) => candidate.startsWith(prefix));
      report = line ? (JSON.parse(line.slice(prefix.length)) as ReadReport) : undefined;
      return report != null;
    })
    .toBe(true);
  return { conversationId, label, report: report! };
}

async function publishedFiles(page: Page, conversationId: string): Promise<TFile[]> {
  const files = await fetchJson<TFile[]>(page, '/api/files', await getAccessToken(page));
  return files.filter(
    (file) => file.context === FileContext.run_artifact && file.conversationId === conversationId,
  );
}

/** SHA-256 of the file as the user downloads it, and of the bytes the sandbox wrote. */
async function fingerprints(page: Page, file: TFile) {
  const download = page.waitForEvent('download');
  await messagesView(page)
    .getByRole('button', { name: `Download ${file.filename}`, exact: true })
    .click();
  const result = await download;
  expect(await result.failure()).toBeNull();
  const stored = createHash('sha256')
    .update(await readFile(await result.path()))
    .digest('hex');
  const response = await page.request.get(
    `${CODE_API_BASE}/__debug/generated?name=${encodeURIComponent(file.filename)}`,
  );
  const { sha256: written } = (await response.json()) as { sha256: string | null };
  return { stored, written };
}

/** The tool answer, which must be its JSON and not an error text. */
function parseAnswer<T>(report: ReadReport): T {
  expect(report.read, 'read_run_file answered with an error').toMatch(/^\{/);
  return JSON.parse(report.read) as T;
}

function readCells(report: ReadReport): Cell[] {
  const answer = parseAnswer<{ kind: string; notice: string; cells: Cell[] }>(report);
  expect(answer.kind).toBe('spreadsheet');
  expect(answer.notice).toMatch(/untrusted/);
  return answer.cells;
}

test.describe('read_run_file', () => {
  test('reads a formula and a typed number, refuses unknown and foreign files, writes nothing', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const agents: string[] = [];
    const files: TFile[] = [];
    try {
      await page.goto('/c/new');
      const { parent, child } = await createAgents(page);
      agents.push(parent.id, child.id);

      const first = await runScenario(page, parent.name!, child.id, 'formula');
      expect(readCells(first.report)).toEqual([
        { address: 'B14', value: '780', formula: 'SUM(B2:B13)' },
      ]);
      expect(first.report.unknown).toMatch(/File not found\./);
      const published = await publishedFiles(page, first.conversationId);
      files.push(...published);
      expect(published.map((file) => file.file_id)).toEqual([first.report.publishedId]);
      const { stored, written } = await fingerprints(page, published[0]);
      expect(written).not.toBeNull();
      expect(stored).toBe(written);

      const second = await runScenario(
        page,
        parent.name!,
        child.id,
        'literal',
        first.report.publishedId,
      );
      expect(readCells(second.report)).toEqual([{ address: 'B14', value: '1234.5' }]);
      expect(second.report.foreign).toBe(second.report.unknown);
      expect(second.report.foreign).toMatch(/File not found\./);
      files.push(...(await publishedFiles(page, second.conversationId)));
    } finally {
      if (files.length > 0) {
        await requestJson(page, {
          path: '/api/files',
          token: await getAccessToken(page),
          method: 'DELETE',
          body: { files },
        });
      }
      for (const agent of agents) await cleanupAgent(page, agent);
    }
  });

  test('reads the requested lines of a CSV, numbered', async ({ page }) => {
    test.setTimeout(180_000);
    const agents: string[] = [];
    const files: TFile[] = [];
    try {
      await page.goto('/c/new');
      const { parent, child } = await createAgents(page);
      agents.push(parent.id, child.id);
      const { conversationId, report } = await runScenario(page, parent.name!, child.id, 'csv');
      const answer = parseAnswer<{
        kind: string;
        start_line: number;
        lines: Array<{ line: number; text: string }>;
      }>(report);
      expect(answer.kind).toBe('text');
      expect(answer.lines).toEqual([{ line: 13, text: 'm12,120' }]);
      files.push(...(await publishedFiles(page, conversationId)));
    } finally {
      if (files.length > 0) {
        await requestJson(page, {
          path: '/api/files',
          token: await getAccessToken(page),
          method: 'DELETE',
          body: { files },
        });
      }
      for (const agent of agents) await cleanupAgent(page, agent);
    }
  });
});
