import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AgentDetail } from './agents.helpers';
import { cleanupAgent, openAgentBuilder, uniqueAgentName } from './agents.helpers';
import { MOCK_ENDPOINTS, getAccessToken, messagesView, requestJson, sendMessage } from './helpers';

/**
 * Fork (snotra) P2: choosing skills for an agent gives it `skill` and `read_file` only. Writing
 * skill files (`create_file`, `edit_file`) opens only when the agent carries
 * `skill_authoring_enabled: true`, even for the owner of the chosen skill.
 */

const REPORT_TOOLS_MARKER = 'E2E_REPORT_TOOLS:';

type SkillSummary = { _id: string; name: string };

const uniqueLabel = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;

async function createOwnedSkill(page: Page, token: string): Promise<SkillSummary> {
  const name = uniqueLabel('e2e-authoring-opt-in');
  return requestJson<SkillSummary>(page, {
    path: '/api/skills',
    token,
    method: 'POST',
    body: {
      name,
      description: 'Use this skill to verify which skill tools an agent receives.',
      body: `# ${name}\n\nUse this skill in the skill authoring opt-in end-to-end test.`,
    },
  });
}

async function deleteSkill(page: Page, token: string, skillId: string): Promise<void> {
  await requestJson(page, {
    path: `/api/skills/${encodeURIComponent(skillId)}`,
    token,
    method: 'DELETE',
  });
}

/** The tools bound to the agent's model call, as the fake model reports them. */
async function reportedTools(
  page: Page,
  token: string,
  skill: SkillSummary,
  skillAuthoringEnabled: boolean,
): Promise<string[]> {
  const agentName = uniqueAgentName('E2E Skill Opt-in Agent');
  const created = await requestJson<AgentDetail>(page, {
    path: '/api/agents',
    token,
    method: 'POST',
    body: {
      name: agentName,
      description: 'Reports the tools it receives with one chosen skill.',
      instructions: 'Reply through the mock e2e model.',
      provider: MOCK_ENDPOINTS[0].label,
      model: MOCK_ENDPOINTS[0].model,
      tools: [],
      skills: [skill._id],
      skills_enabled: true,
      skills_scope: 'selected',
      skill_authoring_enabled: skillAuthoringEnabled,
    },
  });
  try {
    await page.goto('/c/new', { timeout: 10000 });
    const form = await openAgentBuilder(page);
    await form.getByRole('combobox', { name: 'Agent', exact: true }).click();
    await page.getByRole('option', { name: agentName }).click();
    await expect(form.getByLabel('Agent name')).toHaveValue(agentName);
    await form.getByRole('button', { name: 'Select Agent' }).click();

    const label = uniqueLabel(skillAuthoringEnabled ? 'authoring' : 'reading');
    const response = await sendMessage(page, `${REPORT_TOOLS_MARKER}${label}`);
    expect(response.ok()).toBeTruthy();
    const reply = messagesView(page).getByText(new RegExp(`^E2E tools ${label}: `));
    await expect(reply).toBeVisible({ timeout: 30000 });
    const text = (await reply.textContent()) ?? '';
    return text.slice(`E2E tools ${label}: `.length).trim().split(',').filter(Boolean);
  } finally {
    await cleanupAgent(page, created.id);
  }
}

test.describe('skill authoring is opt-in for a saved agent', () => {
  test('a chosen skill gives skill and read_file, without skill writing', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/c/new', { timeout: 10000 });
    const token = await getAccessToken(page);
    const skill = await createOwnedSkill(page, token);
    try {
      const tools = await reportedTools(page, token, skill, false);
      expect(tools).toEqual(expect.arrayContaining(['skill', 'read_file']));
      expect(tools).not.toContain('create_file');
      expect(tools).not.toContain('edit_file');
    } finally {
      await deleteSkill(page, token, skill._id);
    }
  });

  test('skill_authoring_enabled brings skill writing back', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/c/new', { timeout: 10000 });
    const token = await getAccessToken(page);
    const skill = await createOwnedSkill(page, token);
    try {
      const tools = await reportedTools(page, token, skill, true);
      expect(tools).toEqual(
        expect.arrayContaining(['skill', 'read_file', 'create_file', 'edit_file']),
      );
    } finally {
      await deleteSkill(page, token, skill._id);
    }
  });
});
