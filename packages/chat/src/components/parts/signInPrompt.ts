import { useEffect, useState } from 'react';
import type { ToolCallPhase } from '../../core/parts/toolCallPhase';

/**
 * Snotra: the sign-in tool hands the turn back while its prompt is up, and the server keeps the
 * prompt's address and expiry on the finished `sign_in_mcp_<server>` call. Its button stays
 * under that call, after the turn and after a reload, until the provider's page expires or the
 * server reports the user connected.
 */
export function isSavedSignInPromptOpen(
  phase: ToolCallPhase,
  expiresAt: number | undefined,
  now: number = Date.now(),
): boolean {
  return phase === 'completed' && expiresAt != null && expiresAt > now;
}

/** Whether the user is connected to an MCP server, as the host knows it. */
export type UseMCPServerConnected = (serverName: string, enabled: boolean) => boolean;

const useNoConnectionStatus: UseMCPServerConnected = () => false;

/** `setTimeout` runs at once past this delay, so a farther expiry is reached in several steps. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * Whether the saved prompt's button shows now. It goes away at the expiry, by a timer, and as soon
 * as the host reports the user connected to the call's server; the host is asked only while the
 * prompt is open.
 */
export function useSavedSignInPromptOpen({
  phase,
  expiresAt,
  serverName,
  useServerConnected = useNoConnectionStatus,
}: {
  phase: ToolCallPhase;
  expiresAt: number | undefined;
  serverName: string;
  useServerConnected?: UseMCPServerConnected;
}): boolean {
  const [now, setNow] = useState(() => Date.now());
  const open = isSavedSignInPromptOpen(phase, expiresAt, now);
  const connected = useServerConnected(serverName, open && serverName.length > 0);

  useEffect(() => {
    if (!open || expiresAt == null) {
      return;
    }
    const delay = Math.min(Math.max(expiresAt - Date.now(), 0), MAX_TIMER_DELAY_MS);
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [open, expiresAt, now]);

  return open && !connected;
}
