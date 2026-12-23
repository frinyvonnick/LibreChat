import { anonymizeSharedContent } from './share';

const params = {
  newConvoId: 'convo_anon',
  newMessageId: 'msg_anon',
  shareId: 'share_ref',
  snapshotIds: new Set<string>(),
  includeFiles: true,
};

/** Fork (snotra): a shared link does not show the sign-in address kept on a sign-in call. */
describe('anonymizeSharedContent with a saved sign-in prompt', () => {
  it('drops the sign-in address and its expiry from the shared call', () => {
    const content = [
      { type: 'text', text: 'Sign in, then send the request again.' },
      {
        type: 'tool_call',
        tool_call: {
          id: 'call_1',
          name: 'sign_in_mcp_canvas-drop',
          args: '',
          output: 'The user is asked to sign in',
          progress: 1,
          auth: 'https://canvas.example.com/authorize?state=secret-state',
          expires_at: 1_900_000_000_000,
        },
      },
    ];

    const shared = anonymizeSharedContent(content, params) as typeof content;

    expect(shared[1].tool_call).toEqual({
      id: 'call_1',
      name: 'sign_in_mcp_canvas-drop',
      args: '',
      output: 'The user is asked to sign in',
      progress: 1,
    });
    expect(JSON.stringify(shared)).not.toContain('secret-state');
    expect(shared[0]).toBe(content[0]);
    /** The saved message itself keeps its prompt. */
    expect(JSON.stringify(content)).toContain('secret-state');
  });

  it('leaves content without a sign-in prompt as it was', () => {
    const content = [{ type: 'tool_call', tool_call: { id: 'call_1', name: 'echo' } }];

    expect(anonymizeSharedContent(content, params)).toBe(content);
  });
});
