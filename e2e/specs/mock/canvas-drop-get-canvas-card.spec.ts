import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AgentDetail } from './agents.helpers';
import { cleanupAgent, openAgentBuilder, uniqueAgentName } from './agents.helpers';
import {
  MOCK_ENDPOINTS,
  fetchJson,
  getAccessToken,
  messagesView,
  requestJson,
  sendMessage,
} from './helpers';

/**
 * Fork (snotra) P1: the page card under a `get_canvas` call of the agent itself.
 *
 * Snotra reads a page a specialist published by calling `get_canvas` in the main thread. The
 * card of the page is drawn under that call and the panel opens on it during the reply; both
 * survive a reload, as any part of the main thread, without the panel opening again. The fake
 * `canvas-drop` server knows the page `suivi-essai` only.
 */

const MCP_SERVER_NAME = 'canvas-drop';
const GET_CANVAS_TOOL_ID = `get_canvas_mcp_${MCP_SERVER_NAME}`;
const MCP_SERVER_TOOL_ID = `sys__server__sys_mcp_${MCP_SERVER_NAME}`;
const PAGE_ID = 'suivi-essai';
const PAGE_URL = 'https://suivi-essai.yvonnickfrin.page/';
const CARD_SELECTOR = `[data-artifact-trigger="canvas-page-${PAGE_ID}"]`;

type MCPToolsResponse = {
  servers?: Record<string, { tools?: Array<{ pluginKey: string }> }>;
};

async function waitForGetCanvasTool(page: Page, token: string) {
  await expect
    .poll(
      async () => {
        const tools = await fetchJson<MCPToolsResponse>(page, '/api/mcp/tools', token);
        return (tools.servers?.[MCP_SERVER_NAME]?.tools ?? []).map((tool) => tool.pluginKey);
      },
      { timeout: 20000, intervals: [500] },
    )
    .toContain(GET_CANVAS_TOOL_ID);
}

async function selectCanvasAgent(page: Page, token: string): Promise<string> {
  const agentName = uniqueAgentName('E2E Canvas Agent');
  const created = await requestJson<AgentDetail>(page, {
    path: '/api/agents',
    token,
    method: 'POST',
    body: {
      name: agentName,
      description: 'Reads a canvas-drop page for the page card e2e scenario.',
      instructions: 'Reply through the mock e2e model.',
      provider: MOCK_ENDPOINTS[0].label,
      model: MOCK_ENDPOINTS[0].model,
      tools: [MCP_SERVER_TOOL_ID, GET_CANVAS_TOOL_ID],
    },
  });
  const form = await openAgentBuilder(page);
  await form.getByRole('combobox', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name: agentName }).click();
  await expect(form.getByLabel('Agent name')).toHaveValue(agentName);
  await form.getByRole('button', { name: 'Select Agent' }).click();
  return created.id;
}

test.describe('canvas-drop page card under get_canvas', () => {
  test('draws the card and opens the panel, then keeps the card after a reload', async ({
    page,
  }) => {
    test.setTimeout(120000);
    await page.goto('/c/new', { timeout: 10000 });
    const token = await getAccessToken(page);
    let agentId: string | undefined;
    try {
      await waitForGetCanvasTool(page, token);
      agentId = await selectCanvasAgent(page, token);

      // The open panel asks the server for the embed link of the page it shows.
      const embedLink = page.waitForRequest(
        (request) =>
          request.method() === 'POST' && request.url().endsWith('/api/canvas-drop/embed-link'),
      );
      const response = await sendMessage(page, `E2E_CANVAS_GET:${PAGE_ID}`);
      expect(response.ok()).toBeTruthy();
      const messages = messagesView(page);
      await expect(messages.getByText(`E2E canvas get complete: ${PAGE_ID}`)).toBeVisible({
        timeout: 30000,
      });

      const card = messages.locator(CARD_SELECTOR);
      await expect(card).toHaveCount(1);
      await expect(card).toContainText(PAGE_ID);
      await expect(card).toHaveAttribute('aria-expanded', 'true');
      // The panel shows suivi-essai: it loads that page and its tab link points at that page.
      expect((await embedLink).postDataJSON()).toEqual({ canvasId: PAGE_ID });
      const panelTabLink = page
        .getByRole('link', { name: 'Open in a tab', exact: true })
        .and(page.locator(`[href="${PAGE_URL}"]`));
      await expect(panelTabLink).toBeVisible();

      await expect(page).toHaveURL(/\/c\/(?!new)/, { timeout: 15000 });
      await page.reload();
      await expect(messages.getByText(`E2E canvas get complete: ${PAGE_ID}`)).toBeVisible({
        timeout: 15000,
      });
      const reloadedCard = messages.locator(CARD_SELECTOR);
      await expect(reloadedCard).toHaveCount(1);
      await expect(reloadedCard).toContainText(PAGE_ID);
      await expect(reloadedCard).toHaveAttribute('aria-expanded', 'false');
    } finally {
      await cleanupAgent(page, agentId);
    }
  });

  test('draws no card under a failed get_canvas', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/c/new', { timeout: 10000 });
    const token = await getAccessToken(page);
    let agentId: string | undefined;
    try {
      await waitForGetCanvasTool(page, token);
      agentId = await selectCanvasAgent(page, token);

      const response = await sendMessage(page, 'E2E_CANVAS_GET:page-absente');
      expect(response.ok()).toBeTruthy();
      const messages = messagesView(page);
      await expect(messages.getByText('E2E canvas get complete: page-absente')).toBeVisible({
        timeout: 30000,
      });
      await expect(messages.locator('[data-artifact-trigger^="canvas-page-"]')).toHaveCount(0);
    } finally {
      await cleanupAgent(page, agentId);
    }
  });
});
