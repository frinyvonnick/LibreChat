import { z } from 'zod';
import { Constants } from 'librechat-data-provider';
import { DynamicStructuredTool } from '@librechat/agents/langchain/tools';
import type { TEphemeralAgent } from 'librechat-data-provider';
import type { Logger } from 'winston';
import type { MCPManager } from '~/mcp/MCPManager';
import type { AgentWithTools } from './context';
import { clientMCPSelectionFor, describeInstructionsLookupError } from './mcpInstructionServers';
import { applyContextToAgent, getMCPInstructionsForServers } from './context';

/** Instructions of the servers the lookup is asked for, as the manager formats them. */
const instructionsByServer: Record<string, string> = {
  boitier: 'Use recherche for recent facts.',
  'canvas-drop': 'Load the artefacts skill before publishing.',
};

const mcpManager = {
  formatInstructionsForContext: jest.fn(async (serverNames?: string[]) =>
    (serverNames ?? [])
      .filter((name) => instructionsByServer[name] != null)
      .map((name) => `## ${name}\n${instructionsByServer[name]}`)
      .join('\n\n'),
  ),
} as unknown as MCPManager;

const mcpTool = (name: string, server: string) =>
  new DynamicStructuredTool({
    name: `${name}${Constants.mcp_delimiter}${server}`,
    description: name,
    schema: z.object({}),
    func: async () => 'result',
  });

/** A saved agent as one turn sees it: the same tools at every turn. */
const savedAgent = (): AgentWithTools => ({
  id: 'agent_snotra',
  instructions: 'You are Snotra.',
  tools: [mcpTool('recherche', 'boitier'), mcpTool('create_canvas', 'canvas-drop')],
});

/** The system message one turn builds, for the browser's MCP selection of that turn. */
async function systemMessageOfTurn(
  agent: AgentWithTools,
  ephemeralAgent?: TEphemeralAgent,
): Promise<string | undefined> {
  await applyContextToAgent({
    agent,
    agentId: agent.id,
    mcpManager,
    sharedRunContext: 'Tuesday 23 December, 09:42',
    ephemeralAgent,
  });
  return agent.instructions ?? undefined;
}

describe('MCP instructions of a saved agent', () => {
  it('keeps the system message when the browser selection changes between turns', async () => {
    const withoutSelection = await systemMessageOfTurn(savedAgent(), { mcp: [] });
    const withOneServer = await systemMessageOfTurn(savedAgent(), { mcp: ['canvas-drop'] });

    expect(withOneServer).toBe(withoutSelection);
    expect(withoutSelection).toContain('## boitier');
    expect(withoutSelection).toContain('## canvas-drop');
  });

  it('keeps both instruction blocks when a selection naming only servers without instructions empties', async () => {
    /**
     * The sequence seen on 23/12: the boitier and canvas-drop blocks absent together, then
     * present together. Under the upstream rule a selection naming only servers that give no
     * instructions yields no block, and the emptied selection falls back to the tools.
     */
    const withServersWithoutInstructions = await systemMessageOfTurn(savedAgent(), {
      mcp: ['code-machine'],
    });
    const withEmptiedSelection = await systemMessageOfTurn(savedAgent(), { mcp: [] });

    expect(withServersWithoutInstructions).toBe(withEmptiedSelection);
    expect(withServersWithoutInstructions).toContain('## boitier');
    expect(withServersWithoutInstructions).toContain('## canvas-drop');
  });

  it('keeps the system message when the browser selection names servers the agent has no tools from', async () => {
    const withStaleSelection = await systemMessageOfTurn(savedAgent(), { mcp: ['code-machine'] });
    const withoutSelection = await systemMessageOfTurn(savedAgent());

    expect(withStaleSelection).toBe(withoutSelection);
  });
});

describe('clientMCPSelectionFor', () => {
  it('ignores the browser selection for a saved agent, whose tools name its servers', () => {
    expect(clientMCPSelectionFor('agent_snotra', { mcp: ['canvas-drop'] })).toBeUndefined();
  });

  it('keeps the browser selection for an ephemeral agent, whose servers are the selection', () => {
    expect(clientMCPSelectionFor('ephemeral', { mcp: ['canvas-drop'] })).toEqual(['canvas-drop']);
  });

  it('gives nothing for an empty or missing selection', () => {
    expect(clientMCPSelectionFor('ephemeral', { mcp: [] })).toBeUndefined();
    expect(clientMCPSelectionFor('ephemeral', undefined)).toBeUndefined();
  });
});

describe('getMCPInstructionsForServers when the lookup fails', () => {
  it('logs the error name only, without its message or stack', async () => {
    const failingManager = {
      formatInstructionsForContext: jest.fn(async () => {
        throw new TypeError('fetch failed for https://mcp.example.test/sse?token=abc123');
      }),
    } as unknown as MCPManager;
    const logger = { error: jest.fn(), debug: jest.fn() } as unknown as Logger;

    const instructions = await getMCPInstructionsForServers(['boitier'], failingManager, logger);

    expect(instructions).toBe('');
    expect(logger.error).toHaveBeenCalledWith(
      '[AgentContext] MCP instructions lookup error: TypeError',
    );
    const logged = JSON.stringify((logger.error as jest.Mock).mock.calls);
    expect(logged).not.toContain('fetch failed');
    expect(logged).not.toContain('boitier');
  });
});

describe('describeInstructionsLookupError', () => {
  it('names a thrown value that is not an error without reading it', () => {
    expect(describeInstructionsLookupError({ secret: 'value' })).toBe('UnknownError');
    expect(describeInstructionsLookupError(undefined)).toBe('UnknownError');
  });

  it('does not log a name that is not an identifier', () => {
    const error = new Error('boom');
    error.name = 'Bearer sk-secret-value';
    expect(describeInstructionsLookupError(error)).toBe('Error');
  });
});
