import { useRecoilValue } from 'recoil';
import { normalizeServerName } from 'librechat-data-provider';
import type { MCPConnectionStatusResponse } from 'librechat-data-provider';
import { useMCPConnectionStatusQuery } from '~/data-provider/Tools/queries';
import store from '~/store';

/**
 * Snotra: whether the user is connected to an MCP server, from the connection status the client
 * already reads. A saved sign-in button goes away once its server reports connected. `serverName`
 * is the name tool keys use, so status entries are matched by that normalized name.
 */
export function isMCPServerConnected(
  connectionStatus: MCPConnectionStatusResponse['connectionStatus'] | undefined,
  serverName: string,
): boolean {
  return Object.entries(connectionStatus ?? {}).some(
    ([name, status]) =>
      normalizeServerName(name) === serverName && status?.connectionState === 'connected',
  );
}

/** Asks for the status only while `enabled`, and never for a signed-out viewer of a shared link. */
export function useMCPServerConnected(serverName: string, enabled: boolean): boolean {
  const user = useRecoilValue(store.user);
  const { data } = useMCPConnectionStatusQuery({ enabled: enabled && user != null });
  return enabled && isMCPServerConnected(data?.connectionStatus, serverName);
}
