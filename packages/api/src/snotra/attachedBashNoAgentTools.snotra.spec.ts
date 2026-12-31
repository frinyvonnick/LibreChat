import { ATTACHED_WORKSPACE_BASH_SCHEMA, buildAttachedWorkspaceBashSchema } from '~/code/command';

const NO_AGENT_TOOLS =
  'This tool exposes no agent tools; to call tools from a script, use `run_tools_with_bash` when it is offered.';

type CommandSchema = { properties?: { command?: { description?: string } } };

describe('attached workspace bash_tool says it exposes no agent tools', () => {
  test('the command description names run_tools_with_bash for scripts that call tools', () => {
    for (const schema of [
      ATTACHED_WORKSPACE_BASH_SCHEMA,
      buildAttachedWorkspaceBashSchema(60_000, undefined, true, 30_000),
    ]) {
      expect((schema as CommandSchema).properties?.command?.description).toContain(NO_AGENT_TOOLS);
    }
  });
});
