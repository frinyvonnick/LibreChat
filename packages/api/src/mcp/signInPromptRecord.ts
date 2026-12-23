import { ContentTypes } from 'librechat-data-provider';
import { GraphEvents } from '@librechat/agents';
import type { OAuthEventTransport } from './oauth/events';
import type * as t from '~/types';

/**
 * Snotra: the sign-in tool hands the turn back while its prompt is up, and the prompt lives only
 * in the generation stream. When the turn ends, the client shows the saved message instead, so
 * the button went away. These two functions keep the prompt's address and expiry on the
 * `sign_in_mcp_<server>` call of the saved message, where the client draws the button again.
 */

interface RecordedPrompt {
  auth: string;
  expiresAt?: number;
}

/** Prompts published during a request, by the sign-in call they belong to. */
const recorded = new WeakMap<object, Map<string, RecordedPrompt>>();

/** `createMCPReauthenticationPrompt` names a call's prompt `oauth:<tool call id>`. */
const PROMPT_ID_PREFIX = 'oauth:';

function record(owner: object, event: t.ServerSentEvent): void {
  const data = (event as { data?: Record<string, unknown> }).data;
  if (!('event' in event) || data == null) return;
  if (event.event === GraphEvents.ON_RUN_STEP_DELTA) {
    const delta = data.delta as
      | { auth?: unknown; expires_at?: unknown; tool_calls?: Array<{ id?: unknown }> }
      | undefined;
    const id = delta?.tool_calls?.[0]?.id;
    if (typeof delta?.auth !== 'string' || typeof id !== 'string') return;
    if (!id.startsWith(PROMPT_ID_PREFIX)) return;
    const prompts = recorded.get(owner) ?? new Map<string, RecordedPrompt>();
    recorded.set(owner, prompts);
    prompts.set(id.slice(PROMPT_ID_PREFIX.length), {
      auth: delta.auth,
      expiresAt: typeof delta.expires_at === 'number' ? delta.expires_at : undefined,
    });
    return;
  }
  if (event.event === GraphEvents.ON_RUN_STEP_COMPLETED) {
    const id = (data.result as { tool_call?: { id?: unknown } } | undefined)?.tool_call?.id;
    if (typeof id === 'string' && id.startsWith(PROMPT_ID_PREFIX)) {
      recorded.get(owner)?.delete(id.slice(PROMPT_ID_PREFIX.length));
    }
  }
}

/** The same transport, noting for `owner` each prompt it published and each it retired. */
export function recordMCPSignInPrompts(
  owner: object,
  transport: OAuthEventTransport,
): OAuthEventTransport {
  return {
    ...transport,
    sendEvent: (res, event) => {
      transport.sendEvent(res, event);
      record(owner, event);
    },
    jobs: {
      emitChunk: async (streamId, event, options) => {
        await transport.jobs.emitChunk(streamId, event, options);
        record(owner, event);
      },
    },
  };
}

type SavedPart = { type?: string; tool_call?: { id?: string; auth?: string; expires_at?: number } };

/** Puts each prompt `owner` published, and did not retire, on its call in `contentParts`. */
export function stampMCPSignInPrompts(
  owner: object | null | undefined,
  contentParts: ReadonlyArray<SavedPart | null | undefined> | null | undefined,
): void {
  const prompts = owner != null ? recorded.get(owner) : undefined;
  if (!prompts || prompts.size === 0 || !Array.isArray(contentParts)) return;
  for (const part of contentParts) {
    if (part?.type !== ContentTypes.TOOL_CALL || typeof part.tool_call?.id !== 'string') continue;
    const prompt = prompts.get(part.tool_call.id);
    if (!prompt) continue;
    part.tool_call.auth = prompt.auth;
    if (prompt.expiresAt != null) part.tool_call.expires_at = prompt.expiresAt;
  }
}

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
