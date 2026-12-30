import { Providers } from '@librechat/agents';
import { collectNonBaseToolNames, sendBaseToolNames } from './baseToolNames';

type SentRequest = { body: Record<string, unknown>; headers: Headers };

function recordingFetch() {
  const sent: SentRequest[] = [];
  const fetch = async (_input: unknown, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
    return new Response('{}', { status: 200 });
  };
  return { sent, fetch };
}

function functionTool(name: string) {
  return {
    type: 'function',
    function: { name, description: name, parameters: { type: 'object' } },
  };
}

function chatBody(toolNames: string[], extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    model: 'Qwen4-35B-A3B',
    messages: [{ role: 'user', content: 'Lis la page.' }],
    tools: toolNames.map(functionTool),
    stream: true,
    ...extra,
  });
}

function customEndpointConfig(fetch: unknown) {
  return { configuration: { baseURL: 'http://llama-server.invalid/v1', fetch } } as {
    configuration: { baseURL: string; fetch?: unknown };
  };
}

async function send(config: { configuration: { fetch?: unknown } }, body: string) {
  const fetch = config.configuration.fetch as (
    input: string,
    init: RequestInit,
  ) => Promise<Response>;
  await fetch('http://llama-server.invalid/v1/chat/completions', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
  });
}

describe('sendBaseToolNames (fork snotra): the box hears which tools are the agent’s own', () => {
  const discovered = new Set(['fetch_page_mcp_web']);

  it('names the bound tools outside the discovered ones, sorted, beside the existing template options', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendBaseToolNames(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      nonBaseToolNames: discovered,
    });

    await send(
      config,
      chatBody(['tool_search', 'fetch_page_mcp_web', 'bash_tool'], {
        chat_template_kwargs: { enable_thinking: false },
      }),
    );

    expect(endpoint.sent[0].body.chat_template_kwargs).toEqual({
      enable_thinking: false,
      base_tool_names: ['bash_tool', 'tool_search'],
    });
    expect(endpoint.sent[0].body.stream).toBe(true);
    expect(endpoint.sent[0].headers.has('content-length')).toBe(false);
  });

  it('sends the same list whatever the order of the tools', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendBaseToolNames(config, {
      provider: Providers.OPENAI,
      endpoint: 'Inkling',
      nonBaseToolNames: discovered,
    });

    await send(config, chatBody(['bash_tool', 'fetch_page_mcp_web', 'tool_search']));
    await send(config, chatBody(['fetch_page_mcp_web', 'tool_search', 'bash_tool']));

    expect(endpoint.sent[0].body.chat_template_kwargs).toEqual(
      endpoint.sent[1].body.chat_template_kwargs,
    );
  });

  it('leaves a request to another endpoint, or without tools, as it is', async () => {
    const other = recordingFetch();
    const otherConfig = customEndpointConfig(other.fetch);
    sendBaseToolNames(otherConfig, {
      provider: Providers.OPENAI,
      endpoint: 'OpenRouter',
      nonBaseToolNames: discovered,
    });
    await send(otherConfig, chatBody(['bash_tool']));
    expect(other.sent[0].body).not.toHaveProperty('chat_template_kwargs');

    const box = recordingFetch();
    const boxConfig = customEndpointConfig(box.fetch);
    sendBaseToolNames(boxConfig, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      nonBaseToolNames: discovered,
    });
    await send(boxConfig, chatBody([]));
    expect(box.sent[0].body).not.toHaveProperty('chat_template_kwargs');
  });
  it('sends no list when none of the tools is the agent’s own', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendBaseToolNames(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      nonBaseToolNames: discovered,
    });

    await send(
      config,
      chatBody(['fetch_page_mcp_web'], { chat_template_kwargs: { enable_thinking: false } }),
    );

    expect(endpoint.sent[0].body.chat_template_kwargs).toEqual({ enable_thinking: false });
  });
});

describe('collectNonBaseToolNames (fork snotra)', () => {
  it('counts the deferred tools and those the conversation discovered or appended, not the others', () => {
    const toolDefinitions = [
      { name: 'bash_tool' },
      { name: 'tool_search' },
      { name: 'create_canvas_mcp_canvas-drop', defer_loading: true },
      { name: 'fetch_page_mcp_web', defer_loading: false },
      { name: 'search_docs_mcp_docs', defer_loading: false },
    ];
    const configuredToolState = {
      fetch_page_mcp_web: { deferLoading: true },
      search_docs_mcp_docs: { appended: true as const },
      bash_tool: { deferLoading: undefined },
    };

    expect([...collectNonBaseToolNames(toolDefinitions, configuredToolState)].sort()).toEqual([
      'create_canvas_mcp_canvas-drop',
      'fetch_page_mcp_web',
      'search_docs_mcp_docs',
    ]);
  });
});
