/**
 * Fork (snotra): for the box's endpoint, what follows the agent's instructions in a system message
 * of its own.
 *
 * `@librechat/agents` joins, with a blank line between each, the agent's stable instructions
 * (`instructions`: the agent's prompt and its MCP server instructions), the SDK's documentation of
 * the programmatic tools, the conversation instructions, and the dynamic tail
 * (`additional_instructions`: memories, the memory guard, the skill catalog) into one system
 * message (`AgentContext.buildSystemMessage`). The chat template of the box's model (Qwen4) then
 * can only render its tool block before or after that whole message. Before, the model misspells
 * its greetings (« Boujour », « Bjr »); after, a changed memory sits before the tools and the
 * server reads the whole prompt again. With two system messages, the template puts the tools
 * between them: after the instructions, and before everything else.
 *
 * Only for the box (`BOX_ENDPOINTS`): another OpenAI-compatible endpoint may run a template that
 * refuses a second system message, or renders it with no tools in between, for no gain.
 *
 * Done on the request body, at the HTTP boundary, so the SDK's token counts, pruning and
 * summaries still see one system message. A body whose first system message does not start with
 * the instructions (a handoff preamble, a provider cache split into blocks) leaves as it is.
 */
import { Providers } from '@librechat/agents';

/** What the SDK puts between the parts of its system message (`AgentContext.buildSystemMessage`). */
const SYSTEM_PARTS_SEPARATOR = '\n\n';

/**
 * The names of the box's custom endpoint in Snotra's `librechat.yaml` (`endpoints.custom`): its
 * name, and its former name, which conversations and agents already saved still carry. The box's
 * chat template puts the tools between the first two system messages.
 */
export const BOX_ENDPOINTS: ReadonlySet<string> = new Set(['Qwen4-35B-A3B', 'Inkling']);

type Fetch = (input: unknown, init?: RequestInit) => Promise<Response>;

type ChatMessage = { role?: unknown; content?: unknown };

/** The request body with its first system message split in two, or undefined to send it as it is. */
function splitFirstSystemMessage(body: string, instructions: string): string | undefined {
  let parsed: { messages?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const messages = parsed?.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return undefined;
  }
  const first = messages[0] as ChatMessage;
  const head = instructions + SYSTEM_PARTS_SEPARATOR;
  if (
    (first?.role !== 'system' && first?.role !== 'developer') ||
    typeof first.content !== 'string' ||
    !first.content.startsWith(head) ||
    first.content.length === head.length
  ) {
    return undefined;
  }
  /** Everything after the instructions: the programmatic tools' documentation, the conversation
   *  instructions and the dynamic tail, whichever the SDK sent. */
  const tail = first.content.slice(head.length);
  return JSON.stringify({
    ...parsed,
    messages: [
      { ...first, content: instructions },
      { role: first.role, content: tail },
      ...messages.slice(1),
    ],
  });
}

/** `fetch`, sending what follows the instructions in a system message of its own. */
function splittingFetch(inner: Fetch, instructions: string): Fetch {
  return (input, init) => {
    const body = init?.body;
    const split =
      typeof body === 'string' ? splitFirstSystemMessage(body, instructions) : undefined;
    if (split === undefined) {
      return inner(input, init);
    }
    const headers = new Headers(init?.headers);
    headers.delete('content-length');
    return inner(input, { ...init, body: split, headers });
  };
}

/**
 * For the box's endpoint, gives `llmConfig` a `fetch` that sends what follows the instructions in a
 * second system message. Replaces `llmConfig.configuration` with a copy:
 * the agent's own configuration object stays as it is.
 */
export function sendDynamicSystemTailApart(
  llmConfig: { configuration?: { fetch?: unknown } },
  {
    provider,
    endpoint,
    instructions,
  }: { provider?: string | null; endpoint?: string | null; instructions: string },
): void {
  if (
    provider !== Providers.OPENAI ||
    endpoint == null ||
    !BOX_ENDPOINTS.has(endpoint) ||
    instructions === ''
  ) {
    return;
  }
  const inner =
    (llmConfig.configuration?.fetch as Fetch | undefined) ?? (globalThis.fetch as Fetch);
  llmConfig.configuration = {
    ...llmConfig.configuration,
    fetch: splittingFetch(inner, instructions),
  };
}
