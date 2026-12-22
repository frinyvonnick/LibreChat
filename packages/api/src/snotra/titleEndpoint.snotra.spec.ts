/**
 * Fork (snotra): a conversation title sent without the model's reasoning, by configuration alone.
 * The title call of a custom endpoint is routed by `titleEndpoint` to a second custom endpoint of
 * the same server, whose `addParams` switch reasoning off. This replays the title path of
 * `AgentClient.titleConvo` (api/server/controllers/agents/client.js): title settings, the title
 * endpoint's provider config, its options, then `prepareTitleClientOptions`.
 */
import type { AppConfig } from '@librechat/data-schemas';
import type { TEndpoint } from 'librechat-data-provider';
import { getProviderConfig, resolveTitleConfig } from '~/endpoints/config/providers';
import { prepareTitleClientOptions } from '~/agents/client';

jest.mock('~/cache', () => ({
  standardCache: jest.fn(() => ({ get: jest.fn().mockResolvedValue(null) })),
  tokenConfigCache: jest.fn(() => ({ get: jest.fn().mockResolvedValue(null) })),
}));

const dryParams = { dry_multiplier: 0.8, dry_penalty_last_n: 16 };
const reasoningOff = { chat_template_kwargs: { enable_thinking: false } };

const box: Partial<TEndpoint> = {
  name: 'Box',
  apiKey: 'box-key',
  baseURL: 'https://box.example/v1',
  models: { default: ['qwen'] },
  titleConvo: true,
  titleEndpoint: 'Box-titles',
  titleModel: 'qwen',
  titlePrompt: 'French title: {convo}',
  addParams: dryParams,
};

const titles: Partial<TEndpoint> = {
  ...box,
  name: 'Box-titles',
  addParams: { ...dryParams, ...reasoningOff },
};

const appConfig = { endpoints: { custom: [box, titles] } } as unknown as AppConfig;

async function resolveOptions(endpoint: string, model: string) {
  const providerConfig = getProviderConfig({ provider: endpoint, appConfig });
  const options = await providerConfig.getOptions({
    req: { user: { id: 'user-1' }, body: {}, config: appConfig },
    endpoint,
    model_parameters: { model },
    db: { getUserKey: jest.fn(), getUserKeyValues: jest.fn() },
  } as unknown as Parameters<typeof providerConfig.getOptions>[0]);
  return options;
}

describe('a title routed to a title endpoint of the same server (fork snotra)', () => {
  it('reads the title endpoint and model from the conversation endpoint, with its prompt', () => {
    const { customEndpointConfig } = getProviderConfig({ provider: 'Box', appConfig });

    const titleConfig = resolveTitleConfig({ appConfig, endpoint: 'Box', customEndpointConfig });

    expect(titleConfig).toMatchObject({
      titleConvo: true,
      titleEndpoint: 'Box-titles',
      titleModel: 'qwen',
      titlePrompt: 'French title: {convo}',
    });
  });

  it('sends the title endpoint fields with the title call, on the same model', async () => {
    const options = await resolveOptions('Box-titles', 'qwen');

    const clientOptions = prepareTitleClientOptions({
      llmConfig: options.llmConfig as Record<string, unknown>,
      configOptions: options.configOptions as Record<string, unknown>,
    });

    expect(clientOptions.model).toBe('qwen');
    expect(clientOptions.modelKwargs).toEqual({ ...dryParams, ...reasoningOff });
    expect(clientOptions.configuration).toMatchObject({ baseURL: 'https://box.example/v1' });
  });

  it('keeps reasoning on for the conversations of the endpoint', async () => {
    const options = await resolveOptions('Box', 'qwen');

    expect(options.llmConfig).toMatchObject({ model: 'qwen', modelKwargs: dryParams });
    expect(
      (options.llmConfig as { modelKwargs?: Record<string, unknown> }).modelKwargs,
    ).not.toHaveProperty('chat_template_kwargs');
  });
});
