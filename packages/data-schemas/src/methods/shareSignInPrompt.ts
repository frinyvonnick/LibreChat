/**
 * Snotra: the server keeps a sign-in prompt's address (its `state` included) and expiry on the
 * saved `sign_in_mcp_<server>` call, so the button outlives the turn. A shared link must not show
 * them: this returns the content without them, and the same array when no call carries one.
 */
export function dropSharedSignInPrompts(content: unknown[]): unknown[] {
  let result: unknown[] | null = null;
  for (let i = 0; i < content.length; i++) {
    const part = content[i] as { type?: unknown; tool_call?: Record<string, unknown> } | null;
    const toolCall = part?.type === 'tool_call' ? part.tool_call : undefined;
    if (toolCall == null || (!('auth' in toolCall) && !('expires_at' in toolCall))) {
      continue;
    }
    const { auth: _auth, expires_at: _expiresAt, ...kept } = toolCall;
    result ??= [...content];
    result[i] = { ...part, tool_call: kept };
  }
  return result ?? content;
}
