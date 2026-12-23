import { useMCPAppsPolicy } from '~/Providers/MCPAppsPolicyContext';

/**
 * Fork (snotra): the Apps of a server the operator gave a sandbox host of its own load from it,
 * with a View that has an origin (`allow-same-origin`), so a page the App frames keeps its own
 * origin, storage and session. Every other server keeps the shared sandbox and the opaque View of
 * upstream. The server side and the proxy's check live in `api/server/utils/mcpAppSandboxOrigins.js`
 * and `public/mcp-sandbox.html`.
 */

export const VIEW_SANDBOX = 'allow-scripts allow-forms';
export const DEDICATED_VIEW_SANDBOX = 'allow-scripts allow-forms allow-same-origin';

function dedicatedSandboxOf(serverName: string | undefined, dedicated: unknown): string | null {
  if (serverName == null || dedicated == null || typeof dedicated !== 'object') {
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(dedicated, serverName)) {
    return null;
  }
  const url = (dedicated as Record<string, unknown>)[serverName];
  return typeof url === 'string' ? url : null;
}

/** Whether the operator gave `serverName` a sandbox host of its own. */
export function hasDedicatedSandbox(serverName: string | undefined, dedicated: unknown): boolean {
  return dedicatedSandboxOf(serverName, dedicated) != null;
}

/** The sandbox url the App of `serverName` loads from, before `getMCPSandboxUrl` checks it. */
export function appSandboxBase(
  serverName: string | undefined,
  sharedUrl: unknown,
  dedicated: unknown,
): unknown {
  return dedicatedSandboxOf(serverName, dedicated) ?? sharedUrl;
}

/** The `sandbox` attribute the host asks the proxy to give the App's View. */
export function appViewSandbox(serverName: string | undefined, dedicated: unknown): string {
  return dedicatedSandboxOf(serverName, dedicated) != null ? DEDICATED_VIEW_SANDBOX : VIEW_SANDBOX;
}

/** The sandbox url the Apps of `serverName` load from, given the shared one. */
export function useAppSandboxBase(serverName: string | undefined, sharedUrl: unknown): unknown {
  return appSandboxBase(serverName, sharedUrl, useDedicatedSandboxes());
}

/** The dedicated sandbox of each server, published with the MCP Apps policy. */
export function useDedicatedSandboxes(): Record<string, string> | undefined {
  return useMCPAppsPolicy().dedicatedSandboxes;
}
