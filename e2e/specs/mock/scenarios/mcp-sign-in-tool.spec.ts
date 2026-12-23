import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AgentDetail } from '../agents.helpers';
import { NEW_CHAT_PATH, getAccessToken, messagesView, requestJson, sendMessage } from '../helpers';
import {
  cleanupAgent,
  closeMobileDrawer,
  openAgentBuilder,
  uniqueAgentName,
} from '../agents.helpers';

/** `oauthPrompt: on_use`; its tool is not deferred, so the model has nothing of it to call. */
const SERVER_NAME = 'e2e-oauth-deferred';
const SIGN_IN_BUTTON = /Sign-in to 127\.0\.0\.1/i;
const CONVERSATION_PATH = /\/c\/([^/?#]+)/;

type SavedToolCall = { id?: string; name?: string; auth?: string; expires_at?: number };
type SavedMessage = {
  isCreatedByUser?: boolean;
  content?: Array<{ type?: string; tool_call?: SavedToolCall }>;
};

/** An agent on the retained-history mock model, which calls the tools the marker names. */
async function createAgent(
  page: Page,
  token: string,
  name: string,
  tools: string[],
): Promise<AgentDetail> {
  return requestJson<AgentDetail>(page, {
    path: '/api/agents',
    token,
    method: 'POST',
    body: {
      name,
      description: 'Playwright verification of the MCP sign-in tool.',
      instructions: 'Follow the deterministic end-to-end request exactly.',
      provider: 'Mock Retained History',
      model: 'mock-retained-history',
      tools,
      model_parameters: { maxContextTokens: 262_144 },
    },
  });
}

async function selectAgent(page: Page, name: string): Promise<void> {
  const form = await openAgentBuilder(page);
  await form.getByRole('combobox', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name }).click();
  await expect(form.getByLabel('Agent name')).toHaveValue(name);
  await form.getByRole('button', { name: 'Select Agent' }).click();
  await closeMobileDrawer(page);
}

/**
 * Snotra: sends a turn whose model calls the sign-in tool it holds for a signed-out server. The
 * tool shows the prompt and hands the turn back at once: the turn ends with the model's answer
 * while the prompt stays up for the user, after the turn and after a reload.
 */
test('the sign-in prompt does not hold the turn @scenario:mcp-sign-in-tool-does-not-hold-the-turn', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(NEW_CHAT_PATH, { timeout: 10_000 });
  const token = await getAccessToken(page);
  const clearCredential = () =>
    requestJson(page, {
      path: '/api/user/plugins',
      token,
      method: 'POST',
      body: { pluginKey: `mcp_${SERVER_NAME}`, action: 'uninstall', auth: {} },
    });
  let agent: AgentDetail | undefined;

  try {
    await clearCredential();
    const name = uniqueAgentName('E2E Sign-In Tool');
    agent = await createAgent(page, token, name, [`echo_mcp_${SERVER_NAME}`]);
    await selectAgent(page, name);

    const label = `${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
    const admission = await sendMessage(page, `E2E_SIGN_IN_TOOL:${label}`);
    expect(admission.ok()).toBeTruthy();

    const view = messagesView(page);
    await expect(
      view.getByText(/E2E sign-in ended .+: The user is asked to sign in/).first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Stop generating' })).toBeHidden();
    await expect(view.getByRole('button', { name: SIGN_IN_BUTTON })).toHaveCount(1);

    /** The saved message keeps the prompt on the sign-in call, which brings the button back. */
    await expect(page).toHaveURL(CONVERSATION_PATH);
    const conversationId = CONVERSATION_PATH.exec(page.url())?.[1] ?? '';
    const messages = await requestJson<SavedMessage[]>(page, {
      path: `/api/messages/${conversationId}`,
      token,
    });
    const signInCall = messages
      .filter((message) => message.isCreatedByUser === false)
      .flatMap((message) => message.content ?? [])
      .map((part) => part.tool_call)
      .find((toolCall) => toolCall?.name === `sign_in_mcp_${SERVER_NAME}`);
    expect(signInCall?.auth).toMatch(/^http:\/\/127\.0\.0\.1:8767\//);
    expect(signInCall?.expires_at ?? 0).toBeGreaterThan(Date.now());

    await page.reload();
    await expect(
      messagesView(page)
        .getByText(/E2E sign-in ended .+: The user is asked to sign in/)
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(messagesView(page).getByRole('button', { name: SIGN_IN_BUTTON })).toHaveCount(1);
  } finally {
    try {
      await clearCredential();
    } finally {
      if (agent) await cleanupAgent(page, agent.id);
    }
  }
});
