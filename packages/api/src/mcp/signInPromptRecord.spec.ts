import { ContentTypes } from 'librechat-data-provider';
import type { Agent, TMessage } from 'librechat-data-provider';
import type { OAuthEventTransport } from './oauth/events';
import type { CreateMCPSignInsParams } from './signin';
import { recordMCPSignInPrompts, stampMCPSignInPrompts } from './signInPromptRecord';
import { createMultiAgentMapper } from '../agents/client';
import { createMCPSignIns } from './signin';

const AUTH_URL = 'https://auth.test/authorize?state=abc';
const EXPIRES_AT = 1_900_000_000_000;

type Part = {
  type: string;
  tool_call?: { id: string; name: string; output?: string; auth?: string; expires_at?: number };
  text?: string;
};

/** The parts a turn saves after a prompted sign-in: the call, then the model's text. */
const savedParts = (): Part[] => [
  {
    type: ContentTypes.TOOL_CALL,
    tool_call: { id: 'call_1', name: 'sign_in_mcp_Notes', output: 'The user is asked to sign in' },
  },
  { type: ContentTypes.TEXT, text: 'Connecte-toi, puis renvoie ta demande.' },
];

function transport(overrides: Partial<OAuthEventTransport> = {}): OAuthEventTransport {
  return {
    res: { writableEnded: false } as never,
    streamId: null,
    jobs: { emitChunk: jest.fn() } as never,
    sendEvent: () => undefined,
    ...overrides,
  };
}

/** Real sign-ins in the mode that hands the turn back: the provider page is published once. */
async function promptedSignIn(req: object, base: OAuthEventTransport = transport()) {
  const params: CreateMCPSignInsParams = {
    servers: ['Notes'],
    attended: true,
    oauthServers: new Set(['Notes']),
    prompted: new Set(),
    context: {},
    userId: 'user',
    flowManager: { getFlowState: async () => null },
    transport: recordMCPSignInPrompts(req, base),
    findPending: async () => undefined,
    connect: async (_server, { oauthStart }) => {
      await oauthStart(AUTH_URL, { expiresAt: EXPIRES_AT });
      return { success: false, oauthRequired: true };
    },
    reload: async () => ({ toolDefinitions: [], toolRegistry: new Map() }),
    waitForSignIn: false,
  };
  const [signIn] = createMCPSignIns(params);
  return signIn.attended!.signIn({ toolCallId: 'call_1', runId: 'run' });
}

describe('recordMCPSignInPrompts and stampMCPSignInPrompts', () => {
  it('keeps the sign-in button on its call in the saved message, after the turn', async () => {
    const req = {};
    expect(await promptedSignIn(req)).toBe('prompted');

    const parts = savedParts();
    stampMCPSignInPrompts(req, parts);

    expect(parts[0].tool_call).toEqual({
      id: 'call_1',
      name: 'sign_in_mcp_Notes',
      output: 'The user is asked to sign in',
      auth: AUTH_URL,
      expires_at: EXPIRES_AT,
    });
    expect(parts[1]).toEqual(savedParts()[1]);
  });

  it('records a prompt published on the generation stream too', async () => {
    const req = {};
    const emitChunk = jest.fn(async () => undefined);
    await promptedSignIn(
      req,
      transport({ streamId: 'stream', jobCreatedAt: 1, jobs: { emitChunk } as never }),
    );

    const parts = savedParts();
    stampMCPSignInPrompts(req, parts);

    expect(emitChunk).toHaveBeenCalled();
    expect(parts[0].tool_call?.auth).toBe(AUTH_URL);
  });

  it('records nothing when the prompt could not be published', async () => {
    const req = {};
    const emitChunk = jest.fn(async () => {
      throw new Error('stream gone');
    });
    await promptedSignIn(
      req,
      transport({ streamId: 'stream', jobCreatedAt: 1, jobs: { emitChunk } as never }),
    );

    const parts = savedParts();
    stampMCPSignInPrompts(req, parts);

    expect(parts[0].tool_call?.auth).toBeUndefined();
  });

  it('drops a prompt the turn retired, and keeps one request away from another', async () => {
    const req = {};
    const sent: unknown[] = [];
    const recorded = recordMCPSignInPrompts(
      req,
      transport({ sendEvent: (_res, event) => sent.push(event) }),
    );
    const step = 'step_oauth_login_Notes:oauth:call_1';
    const toolCall = { id: 'oauth:call_1', name: 'oauth_mcp_Notes', type: 'tool_call_chunk' };
    recorded.sendEvent(recorded.res, {
      event: 'on_run_step_delta',
      data: { id: step, delta: { type: 'tool_calls', tool_calls: [toolCall], auth: AUTH_URL } },
    });
    const other = savedParts();
    stampMCPSignInPrompts({}, other);
    expect(other[0].tool_call?.auth).toBeUndefined();

    recorded.sendEvent(recorded.res, {
      event: 'on_run_step_completed',
      data: {
        result: {
          id: step,
          index: 0,
          tool_call: { ...toolCall, output: 'OAuth authentication ended' },
        },
      },
    });
    const parts = savedParts();
    stampMCPSignInPrompts(req, parts);

    expect(sent).toHaveLength(2);
    expect(parts[0].tool_call?.auth).toBeUndefined();
  });
});

/** Fork (snotra): the sign-in address kept on a saved call never reaches the model. */
describe('createMultiAgentMapper with a saved sign-in prompt', () => {
  it('leaves the address out of the transfer text the next agent reads', () => {
    const primary = { id: 'agent_a', name: 'Router', edges: [{ from: 'agent_a', to: 'agent_b' }] };
    const configs = new Map([['agent_b', { id: 'agent_b', name: 'Publisher' }]]);
    const mapMessage = createMultiAgentMapper(primary as Agent, configs as Map<string, Agent>);
    const message = {
      messageId: 'msg_1',
      isCreatedByUser: false,
      content: [
        {
          type: ContentTypes.TOOL_CALL,
          agentId: 'agent_a',
          tool_call: { id: 'call_t', name: 'lc_transfer_to_agent_b', args: '{}', output: '' },
        },
        {
          type: ContentTypes.TOOL_CALL,
          agentId: 'agent_b',
          tool_call: {
            id: 'call_1',
            name: 'sign_in_mcp_Notes',
            args: '',
            output: 'The user is asked to sign in',
            auth: AUTH_URL,
            expires_at: EXPIRES_AT,
          },
        },
      ],
    } as unknown as TMessage;

    const mapped = mapMessage(message);

    const sent = JSON.stringify(mapped.content);
    expect(sent).toContain('sign_in_mcp_Notes');
    expect(sent).not.toContain(AUTH_URL);
    expect(sent).not.toContain(String(EXPIRES_AT));
    /** The saved message keeps its prompt for the button. */
    expect(JSON.stringify(message.content)).toContain(AUTH_URL);
  });
});
