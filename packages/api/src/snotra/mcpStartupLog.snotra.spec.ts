/**
 * Fork (snotra): the MCP startup log tells what each configured server offers. On 29/12 the
 * summary said "0 tools" while the boitier server announced 2, and the computer server printed
 * "Tools: undefined": the summary counted only the tools of connections shared by every user,
 * and a server inspected only at each person's connection had no tool list to print.
 */
import type { ParsedServerConfig } from '~/mcp/types';
import { describeMCPStartupCatalog, formatInspectedTools } from './mcpStartupLog';

const tool = (name: string) => ({
  [name]: { type: 'function' as const, function: { name, description: '', parameters: {} } },
});

/** The five servers of the prod librechat.yaml, as their startup inspection leaves them. */
const configs = {
  boitier: {
    type: 'streamable-http',
    url: 'http://mcp-boitier:3030/mcp',
    requestHeaders: { 'x-snotra-turn-id': '{{LIBRECHAT_BODY_MESSAGEID}}' },
    tools: 'recherche, fetch_residentiel',
    toolFunctions: { ...tool('recherche_mcp_boitier'), ...tool('fetch_residentiel_mcp_boitier') },
  },
  'canvas-drop': { type: 'streamable-http', url: 'https://example.test/mcp', requiresOAuth: true },
  atelier: {
    type: 'streamable-http',
    url: 'http://mcp-atelier:3040/mcp',
    headers: { 'x-librechat-user-id': '{{LIBRECHAT_USER_ID}}' },
  },
  computer: {
    type: 'streamable-http',
    url: 'https://computer.example.test/mcp',
    headers: { 'x-librechat-user-id': '{{LIBRECHAT_USER_ID}}' },
  },
  shared: {
    type: 'streamable-http',
    url: 'http://shared:3000/mcp',
    tools: 'one',
    toolFunctions: tool('one_mcp_shared'),
  },
} as unknown as Record<string, ParsedServerConfig>;

describe('the summary line of the MCP startup', () => {
  it('counts the tools inspected on per-person servers, and names the servers listed later', () => {
    expect(
      describeMCPStartupCatalog({
        serverNames: Object.keys(configs),
        configs,
        sharedToolCount: 1,
      }),
    ).toBe(
      '[MCP] Initialized with 5 configured servers and 1 tool shared by every user;' +
        ' 2 tools inspected on servers connected per person (boitier);' +
        ' 3 servers list their tools at each person’s connection (canvas-drop, atelier, computer).',
    );
  });

  it('keeps the short line when every server shares its connection', () => {
    expect(
      describeMCPStartupCatalog({
        serverNames: ['shared'],
        configs,
        sharedToolCount: 1,
      }),
    ).toBe('[MCP] Initialized with 1 configured server and 1 tool shared by every user.');
  });

  it('names a server kept as a failed-inspection stub as failed, not as shared or listed later', () => {
    const stubs = {
      shared: {
        ...configs.shared,
        tools: undefined,
        toolFunctions: undefined,
        inspectionFailed: true,
      },
      computer: { ...configs.computer, inspectionFailed: true },
    } as unknown as Record<string, ParsedServerConfig>;

    expect(
      describeMCPStartupCatalog({
        serverNames: ['shared', 'computer'],
        configs: stubs,
        sharedToolCount: 0,
      }),
    ).toBe(
      '[MCP] Initialized with 2 configured servers and 0 tools shared by every user;' +
        ' 2 servers failed at startup (shared, computer).',
    );
  });

  it('says which configured server has no config after the startup, rather than skip it', () => {
    expect(
      describeMCPStartupCatalog({ serverNames: ['shared', 'broken'], configs, sharedToolCount: 1 }),
    ).toBe(
      '[MCP] Initialized with 2 configured servers and 1 tool shared by every user;' +
        ' 1 server failed at startup (broken).',
    );
  });
});

describe('the Tools line of a server summary', () => {
  it('says a tool list waits for the person’s connection instead of printing undefined', () => {
    expect(formatInspectedTools(undefined)).toBe('listed at each person’s connection');
  });

  it('prints the inspected names, or none for an empty list', () => {
    expect(formatInspectedTools('recherche, fetch_residentiel')).toBe(
      'recherche, fetch_residentiel',
    );
    expect(formatInspectedTools('')).toBe('none');
  });
});
