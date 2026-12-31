import { createCodeBridgeStatusPoller, getCodeBridgeWorkerStatus } from './bridge';

describe('Snotra: worker status per account', () => {
  const readyStatus = (workspaceId: string) =>
    Response.json({
      protocolVersion: 1,
      workerId: 'machines',
      online: true,
      ready: true,
      leaseExpiresInMs: 45_000,
      capabilities: {
        statefulWorkspace: false,
        runtimes: [],
        sandboxProfile: 'native-srt',
        workspaceTools: {
          protocolVersion: 1,
          operations: ['list_files'],
          workspaces: [{ id: workspaceId }],
        },
      },
    });

  it('joins the signed account token in x-code-owner-token, never the account in clear, so the relay answers with that account’s machines only', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(readyStatus('vm:recette'));
    await getCodeBridgeWorkerStatus({
      baseURL: 'https://code.example.com/v1',
      token: 'pairing',
      workerId: 'machines',
      ownerToken: 'signed.account.token',
      fetchImpl,
    });
    const headers = new Headers(fetchImpl.mock.calls[0][1].headers);
    expect(headers.get('x-code-owner-token')).toBe('signed.account.token');
    expect(headers.has('x-code-owner-subject')).toBe(false);
  });

  it('sends no account header without an account', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(readyStatus('zed'));
    await getCodeBridgeWorkerStatus({
      baseURL: 'https://code.example.com/v1',
      token: 'pairing',
      workerId: 'machines',
      fetchImpl,
    });
    expect(new Headers(fetchImpl.mock.calls[0][1].headers).has('x-code-owner-token')).toBe(false);
  });

  it('never serves one account the cached status of another', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(readyStatus('mac:zed'))
      .mockResolvedValueOnce(readyStatus('vm:recette'));
    const poll = createCodeBridgeStatusPoller({ fetchImpl });
    const params = {
      baseURL: 'https://code.example.com/v1',
      token: 'pairing',
      workerId: 'machines',
    };
    const yvonnick = await poll({
      ...params,
      ownerSubject: 'yvonnick-logto',
      ownerToken: 'token-yvonnick',
    });
    const snotraDev = await poll({
      ...params,
      ownerSubject: 'snotradev-logto',
      ownerToken: 'token-snotradev',
    });
    expect(new Headers(fetchImpl.mock.calls[1][1].headers).get('x-code-owner-token')).toBe(
      'token-snotradev',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(snotraDev)).toContain('vm:recette');
    expect(JSON.stringify(snotraDev)).not.toContain('mac:zed');
    expect(JSON.stringify(yvonnick)).toContain('mac:zed');
  });
});
