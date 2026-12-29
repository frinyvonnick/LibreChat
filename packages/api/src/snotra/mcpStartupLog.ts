/**
 * Fork (snotra) — what the MCP startup log says each configured server offers.
 *
 * The upstream summary counts only the tools of the connections shared by every user, so a
 * server reached per person (request headers, user placeholders, OAuth) added nothing to it: on
 * 29/12 it read "0 tools" while the boitier server announced 2. And a server whose tools are
 * listed only at each person's connection printed "Tools: undefined". These lines now say both.
 */
import type { ParsedServerConfig } from '~/mcp/types';
import { canUseAppConnection } from '~/mcp/utils';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The value of the "Tools:" line of a server summary. */
export function formatInspectedTools(tools: string | undefined): string {
  if (tools == null) return 'listed at each person’s connection';
  return tools === '' ? 'none' : tools;
}

/** The summary line, from the configs the startup inspection left in the registry. */
export function describeMCPStartupCatalog({
  serverNames,
  configs,
  sharedToolCount,
}: {
  serverNames: string[];
  configs: Record<string, ParsedServerConfig>;
  sharedToolCount: number;
}): string {
  const perPerson: string[] = [];
  const listedLater: string[] = [];
  const failed: string[] = [];
  let perPersonToolCount = 0;
  for (const name of serverNames) {
    const config = configs[name];
    /** A failed inspection leaves a stub (`addServerStub`), not a missing config. */
    if (config == null || config.inspectionFailed === true) {
      failed.push(name);
    } else if (canUseAppConnection(config)) {
      continue;
    } else if (config.toolFunctions != null) {
      perPerson.push(name);
      perPersonToolCount += Object.keys(config.toolFunctions).length;
    } else {
      listedLater.push(name);
    }
  }
  const parts = [
    `[MCP] Initialized with ${plural(serverNames.length, 'configured server')} and ${plural(sharedToolCount, 'tool')} shared by every user`,
  ];
  if (perPerson.length > 0) {
    parts.push(
      ` ${plural(perPersonToolCount, 'tool')} inspected on servers connected per person (${perPerson.join(', ')})`,
    );
  }
  if (listedLater.length > 0) {
    parts.push(
      ` ${listedLater.length === 1 ? '1 server lists its' : `${listedLater.length} servers list their`} tools at each person’s connection (${listedLater.join(', ')})`,
    );
  }
  if (failed.length > 0) {
    parts.push(` ${plural(failed.length, 'server')} failed at startup (${failed.join(', ')})`);
  }
  return `${parts.join(';')}.`;
}
