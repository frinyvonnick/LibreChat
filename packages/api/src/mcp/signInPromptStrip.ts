/**
 * Snotra: the saved `sign_in_mcp_<server>` call keeps its prompt's address and expiry for the
 * button only (`signInPromptRecord.ts`). This file stays apart from it so `agents/client.ts` can
 * strip them without importing the OAuth event transport, which imports `agents/client.ts` back.
 */

export type SavedPart = {
  type?: string;
  tool_call?: { id?: string; auth?: string; expires_at?: number };
};

/**
 * The part as the model may read it: without the prompt's address (its `state` included) and
 * expiry, which the saved call keeps for the button only. The same part when it carries none.
 */
export function withoutMCPSignInPrompt<T>(part: T): T {
  const toolCall = (part as SavedPart | null)?.tool_call;
  if (toolCall == null || (!('auth' in toolCall) && !('expires_at' in toolCall))) {
    return part;
  }
  const { auth: _auth, expires_at: _expiresAt, ...kept } = toolCall;
  return { ...part, tool_call: kept };
}
