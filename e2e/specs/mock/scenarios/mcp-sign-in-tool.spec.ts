import { expect, test } from '@playwright/test';
import type { AgentDetail } from '../agents.helpers';
import { NEW_CHAT_PATH, getAccessToken, messagesView, requestJson, sendMessage } from '../helpers';
import { cleanupAgent, uniqueAgentName } from '../agents.helpers';
import { createAgent, selectAgent } from '../subagents.helpers';

/** `oauthPrompt: on_use`; its tool is not deferred, so the model has nothing of it to call. */
const SERVER_NAME = 'e2e-oauth-deferred';
const SIGN_IN_BUTTON = /Sign-in to 127\.0\.0\.1/i;

/**
 * Snotra: sends a turn whose model calls the sign-in tool it holds for a signed-out server. The
 * tool shows the prompt and hands the turn back at once: the turn ends with the model's answer
 * while the prompt stays up for the user.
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
    agent = await createAgent(page, token, name, undefined, [`echo_mcp_${SERVER_NAME}`]);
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
  } finally {
    try {
      await clearCredential();
    } finally {
      if (agent) await cleanupAgent(page, agent.id);
    }
  }
});
