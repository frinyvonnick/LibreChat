import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AgentDetail } from '../agents.helpers';
import {
  NEW_CHAT_PATH,
  getAccessToken,
  messagesView,
  requestJson,
  sendMessageAndWaitForCompletion,
  uniqueName,
} from '../helpers';
import {
  cleanupAgent,
  closeMobileDrawer,
  openAgentBuilder,
  uniqueAgentName,
} from '../agents.helpers';

/** `oauthPrompt: on_use` with a declared catalog (e2e/config/librechat.e2e.yaml). */
const SERVER_NAME = 'e2e-oauth-deferred';
const CONVERSATION_PATH = /\/c\/([^/?#]+)/;

type ListedServer = { authenticated?: boolean; authorizationState?: string };

/** Requests the fake OAuth server received on this server's `/mcp` (`?fixture=deferred`). */
async function deferredFixtureRequests(page: Page): Promise<number> {
  const response = await page.request.get('http://127.0.0.1:8767/__requests');
  const counts = (await response.json()) as Record<string, number>;
  return counts.deferred ?? 0;
}

type ConnectionStatus = { connectionStatus?: string; authorizationState?: string };
type SavedMessage = {
  isCreatedByUser?: boolean;
  content?: Array<{ tool_call?: { name?: string; auth?: string } }>;
};

async function createAgent(page: Page, token: string, name: string): Promise<AgentDetail> {
  return requestJson<AgentDetail>(page, {
    path: '/api/agents',
    token,
    method: 'POST',
    body: {
      name,
      description: 'Playwright verification of the on_use sign-in without a stored token.',
      instructions: 'Follow the deterministic end-to-end request exactly.',
      provider: 'Mock Retained History',
      model: 'mock-retained-history',
      tools: [`echo_mcp_${SERVER_NAME}`],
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

/** A turn that opened a sign-in flow leaves the server `connecting` (authorizing) for 10 min. */
async function connectionStatus(page: Page, token: string): Promise<ConnectionStatus> {
  return requestJson<ConnectionStatus>(page, {
    path: `/api/mcp/connection/status/${SERVER_NAME}`,
    token,
  });
}

async function expectNoSignInFlowOpened(page: Page, token: string): Promise<void> {
  const status = await connectionStatus(page, token);
  expect(status.connectionStatus).not.toBe('connecting');
  expect(status.authorizationState).not.toBe('authorizing');
}

async function replyTurn(page: Page, prefix: string): Promise<void> {
  const reply = uniqueName(prefix);
  await sendMessageAndWaitForCompletion(page, `E2E_REPLY:${reply}`);
  await expect(messagesView(page).getByText(reply).last()).toBeVisible({ timeout: 30_000 });
}

/**
 * Fork (snotra), recette du 27/12: a user who never signed in opened, at the start of every
 * turn, a sign-in flow of 10 min and logged « OAuth handling failed », for a server whose
 * sign-in waits for the first tool call anyway. Without a stored token, the turn now settles
 * the sign-in without connecting.
 */
test.describe('an on_use server, for a user without a stored token', () => {
  let token = '';
  let agent: AgentDetail | undefined;

  const clearCredential = (page: Page) =>
    requestJson(page, {
      path: '/api/user/plugins',
      token,
      method: 'POST',
      body: { pluginKey: `mcp_${SERVER_NAME}`, action: 'uninstall', auth: {} },
    });

  test.beforeEach(async ({ page }) => {
    await page.goto(NEW_CHAT_PATH, { timeout: 10_000 });
    token = await getAccessToken(page);
    await clearCredential(page);
    const name = uniqueAgentName('E2E On-Use Without Token');
    agent = await createAgent(page, token, name);
    await selectAgent(page, name);
  });

  test.afterEach(async ({ page }) => {
    try {
      await clearCredential(page);
    } finally {
      if (agent) await cleanupAgent(page, agent.id);
      agent = undefined;
    }
  });

  test('opens no sign-in flow at the start of a turn, turn after turn @scenario:mcp-oauth-on-use-without-token', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await replyTurn(page, 'first');
    await expectNoSignInFlowOpened(page, token);
    await replyTurn(page, 'second');
    await expectNoSignInFlowOpened(page, token);
  });

  /** The tool list of the interface tried to connect, and logged « OAuth handling failed », for a
   *  server it could only list as needing sign-in. A credential change clears the catalog's
   *  30-minute retry delay, so the listing right after one discovers the server afresh. */
  test('lists the server as needing sign-in without trying to connect @scenario:mcp-oauth-on-use-tools-list-without-token', async ({
    page,
  }) => {
    await clearCredential(page);
    const before = await deferredFixtureRequests(page);
    const listed = await requestJson<{ servers: Record<string, ListedServer> }>(page, {
      path: '/api/mcp/tools',
      token,
    });
    expect(listed.servers[SERVER_NAME]?.authenticated).toBe(false);
    expect(listed.servers[SERVER_NAME]?.authorizationState).toBe('reauth_required');
    expect(await deferredFixtureRequests(page)).toBe(before);
  });

  test('opens no sign-in flow at the start of a turn after an earlier invitation ended @scenario:mcp-oauth-on-use-after-invitation-ended', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    /** The sign-in tool invites the user; refusing at the provider ends that flow, as its
     *  expiry would: both leave it FAILED. */
    await sendMessageAndWaitForCompletion(page, `E2E_SIGN_IN_TOOL:${uniqueName('invite')}`);
    await expect(
      messagesView(page)
        .getByText(/E2E sign-in ended .+: The user is asked to sign in/)
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(CONVERSATION_PATH);
    const conversationId = CONVERSATION_PATH.exec(page.url())?.[1] ?? '';
    const messages = await requestJson<SavedMessage[]>(page, {
      path: `/api/messages/${conversationId}`,
      token,
    });
    const auth = messages
      .filter((message) => message.isCreatedByUser === false)
      .flatMap((message) => message.content ?? [])
      .map((part) => part.tool_call)
      .find((toolCall) => toolCall?.name === `sign_in_mcp_${SERVER_NAME}`)?.auth;
    expect(auth).toMatch(/^http:\/\/127\.0\.0\.1:8767\//);

    const refusal = new URL(auth ?? '');
    refusal.searchParams.set('deny', '1');
    const invitationTab = await page.context().newPage();
    await invitationTab.goto(refusal.toString());
    await invitationTab.close();
    await expect
      .poll(async () => (await connectionStatus(page, token)).authorizationState, {
        timeout: 15_000,
      })
      .not.toBe('authorizing');

    await replyTurn(page, 'after-invitation');
    await expectNoSignInFlowOpened(page, token);
  });
});
