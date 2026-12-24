import { Providers } from '@librechat/agents';
import { sendDynamicSystemTailApart } from './systemTail';

const INSTRUCTIONS = 'You are Snotra.\n\n# MCP Server Instructions\nUse the tools.';
const TAIL_ONE =
  'Only use set_memory when asked.\n\n# Existing memory about the user:\n1. Lives in Nantes.';
const TAIL_TWO = `${TAIL_ONE}\n\n2. Has a cat.`;

type SentRequest = { body: Record<string, unknown>; headers: Headers };

function recordingFetch() {
  const sent: SentRequest[] = [];
  const fetch = async (_input: unknown, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
    return new Response('{}', { status: 200 });
  };
  return { sent, fetch };
}

function chatBody(system: string) {
  return JSON.stringify({
    model: 'Qwen4-35B-A3B',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: 'Dis-moi bonjour.' },
    ],
    stream: true,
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

describe('sendDynamicSystemTailApart (fork snotra): the dynamic tail in a system message of its own', () => {
  it('sends the stable instructions, then the dynamic tail, as two system messages', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      instructions: INSTRUCTIONS,
    });

    await send(config, chatBody(`${INSTRUCTIONS}\n\n${TAIL_ONE}`));

    expect(endpoint.sent[0].body.messages).toEqual([
      { role: 'system', content: INSTRUCTIONS },
      { role: 'system', content: TAIL_ONE },
      { role: 'user', content: 'Dis-moi bonjour.' },
    ]);
    expect(endpoint.sent[0].body.stream).toBe(true);
  });

  it('keeps the first message byte for byte when only the dynamic tail changes', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      instructions: INSTRUCTIONS,
    });

    await send(config, chatBody(`${INSTRUCTIONS}\n\n${TAIL_ONE}`));
    await send(config, chatBody(`${INSTRUCTIONS}\n\n${TAIL_TWO}`));

    const [first, second] = endpoint.sent.map(({ body }) => body.messages as unknown[]);
    expect(JSON.stringify(second[0])).toBe(JSON.stringify(first[0]));
    expect(second[1]).toEqual({ role: 'system', content: TAIL_TWO });
  });

  it('drops the content length of the original body, which no longer matches', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      instructions: INSTRUCTIONS,
    });

    await send(config, chatBody(`${INSTRUCTIONS}\n\n${TAIL_ONE}`));

    expect(endpoint.sent[0].headers.get('content-length')).toBeNull();
    expect(endpoint.sent[0].headers.get('content-type')).toBe('application/json');
  });

  it('sends the request as it is when the system message does not start with the instructions', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      instructions: INSTRUCTIONS,
    });
    const handoff = `## Multi-Agent Workflow\nYou are "Snotra".\n\n${INSTRUCTIONS}\n\n${TAIL_ONE}`;
    const alone = chatBody(INSTRUCTIONS);

    await send(config, chatBody(handoff));
    await send(config, alone);

    expect((endpoint.sent[0].body.messages as unknown[])[0]).toEqual({
      role: 'system',
      content: handoff,
    });
    expect(endpoint.sent[1].body).toEqual(JSON.parse(alone));
    expect(endpoint.sent[1].headers.get('content-length')).toBe(String(alone.length));
  });

  it('leaves the shared configuration of the agent untouched', () => {
    const endpoint = recordingFetch();
    const configuration = { baseURL: 'http://llama-server.invalid/v1', fetch: endpoint.fetch };
    const config = { configuration };
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Qwen4-35B-A3B',
      instructions: INSTRUCTIONS,
    });

    expect(configuration.fetch).toBe(endpoint.fetch);
    expect(config.configuration).not.toBe(configuration);
    expect(config.configuration.baseURL).toBe(configuration.baseURL);
  });

  it('splits for the box under its former name too', async () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'Inkling',
      instructions: INSTRUCTIONS,
    });

    await send(config, chatBody(`${INSTRUCTIONS}\n\n${TAIL_ONE}`));

    expect((endpoint.sent[0].body.messages as unknown[]).slice(0, 2)).toEqual([
      { role: 'system', content: INSTRUCTIONS },
      { role: 'system', content: TAIL_ONE },
    ]);
  });

  it('changes nothing for a custom endpoint other than the box, whose template may refuse a second system message', () => {
    const endpoint = recordingFetch();
    const config = customEndpointConfig(endpoint.fetch);
    sendDynamicSystemTailApart(config, {
      provider: Providers.OPENAI,
      endpoint: 'OpenRouter',
      instructions: INSTRUCTIONS,
    });

    expect(config.configuration.fetch).toBe(endpoint.fetch);
  });

  it('changes nothing for a native endpoint, or without instructions', () => {
    const endpoint = recordingFetch();
    for (const [provider, name, instructions] of [
      [Providers.OPENAI, Providers.OPENAI, INSTRUCTIONS],
      [Providers.ANTHROPIC, 'anthropic', INSTRUCTIONS],
      [Providers.OPENAI, 'Qwen4-35B-A3B', ''],
    ] as const) {
      const config = customEndpointConfig(endpoint.fetch);
      sendDynamicSystemTailApart(config, { provider, endpoint: name, instructions });
      expect(config.configuration.fetch).toBe(endpoint.fetch);
    }
  });
});
