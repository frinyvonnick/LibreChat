import { expect, test } from '@playwright/test';
import { ContentTypes, FileContext } from 'librechat-data-provider';
import type { TFile, TMessage } from 'librechat-data-provider';
import type { Page } from '@playwright/test';
import type { AgentDetail } from './agents.helpers';
import { cleanupAgent, openAgentBuilder, uniqueAgentName } from './agents.helpers';
import {
  MOCK_ENDPOINTS,
  fetchJson,
  uniqueName,
  sendMessage,
  messagesView,
  requestJson,
  getAccessToken,
} from './helpers';

/**
 * Fork (snotra): the copies a producer spawns of itself (`self`) share files like any
 * subagent. The production copy publishes its output; the review copy, its sister, reads it
 * with `read_run_file`; a named agent of the same parent still cannot. The fake model scripts
 * every agent; the producer's last reply reports the three outcomes.
 */

type GenerationStart = { conversationId: string };
type CopiesReport = {
  production: { publishedId?: string; error?: string };
  review?: string;
  other?: string;
};
type Cell = { address: string; value: string; formula?: string };

const prompt = (label: string, otherId: string) =>
  `E2E_RUN_FILE_COPIES:${JSON.stringify({ label, otherId })}`;

async function createAgents(page: Page) {
  const token = await getAccessToken(page);
  const create = (name: string, fields: Pick<AgentDetail, 'tools' | 'subagents'>) =>
    requestJson<AgentDetail>(page, {
      path: '/api/agents',
      token,
      method: 'POST',
      body: {
        name,
        instructions: 'Follow the copies test request exactly.',
        provider: MOCK_ENDPOINTS[1].label,
        model: MOCK_ENDPOINTS[1].model,
        ...fields,
      },
    });
  const other = await create(uniqueAgentName('E2E Run File Copies Other'), {
    tools: ['execute_code'],
  });
  const producer = await create(uniqueAgentName('E2E Run File Copies Producer'), {
    tools: ['execute_code'],
    subagents: { enabled: true, allowSelf: true, shareFiles: true, agent_ids: [other.id] },
  });
  return { producer, other };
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

async function runScenario(
  page: Page,
  producerName: string,
  otherId: string,
): Promise<{ conversationId: string; report: CopiesReport }> {
  const label = uniqueName('copies');
  await page.goto('/c/new');
  await selectAgent(page, producerName);
  const admission = await sendMessage(page, prompt(label, otherId));
  const { conversationId } = (await admission.json()) as GenerationStart;
  const prefix = `E2E copies result ${label} `;
  await expect(messagesView(page)).toContainText(prefix, { timeout: 90_000 });
  const token = await getAccessToken(page);
  let report: CopiesReport | undefined;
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
      report = line ? (JSON.parse(line.slice(prefix.length)) as CopiesReport) : undefined;
      return report != null;
    })
    .toBe(true);
  return { conversationId, report: report! };
}

test.describe('self copies and run files', () => {
  test('a production copy publishes, its sister reads the file, a named sibling cannot', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const agents: string[] = [];
    let files: TFile[] = [];
    try {
      await page.goto('/c/new');
      const { producer, other } = await createAgents(page);
      agents.push(producer.id, other.id);

      const { conversationId, report } = await runScenario(page, producer.name!, other.id);

      expect(report.production.error, 'the production copy could not publish').toBeUndefined();
      expect(report.production.publishedId).toBeTruthy();
      const all = await fetchJson<TFile[]>(page, '/api/files', await getAccessToken(page));
      files = all.filter(
        (file) =>
          file.context === FileContext.run_artifact && file.conversationId === conversationId,
      );
      expect(files.map((file) => file.file_id)).toEqual([report.production.publishedId]);

      expect(report.review, 'the review copy could not read its sister file').toMatch(/^\{/);
      const answer = JSON.parse(report.review!) as { kind: string; cells: Cell[] };
      expect(answer.kind).toBe('spreadsheet');
      expect(answer.cells).toEqual([{ address: 'B14', value: '780', formula: 'SUM(B2:B13)' }]);

      expect(report.other).toMatch(/File not found\./);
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
