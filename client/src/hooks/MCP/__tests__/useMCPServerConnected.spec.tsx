import React from 'react';
import { RecoilRoot } from 'recoil';
import { renderHook } from '@testing-library/react';
import type { MCPConnectionStatusResponse, TUser } from 'librechat-data-provider';
import { appMessagePartsHost } from '~/Providers/MessagePartsHostContext';
import { useMCPServerConnected } from '../useMCPServerConnected';
import store from '~/store';

const mockUseMCPConnectionStatusQuery = jest.fn();
jest.mock('~/data-provider/Tools/queries', () => ({
  ...jest.requireActual('~/data-provider/Tools/queries'),
  useMCPConnectionStatusQuery: (config: unknown) => mockUseMCPConnectionStatusQuery(config),
}));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('~/hooks/MCP', () => ({
  useMCPServerNames: () => [],
  useMCPIconMap: () => new Map(),
}));

const signedInUser = { id: 'user-1' } as TUser;

const withUser =
  (user: TUser | undefined) =>
  ({ children }: { children: React.ReactNode }) => (
    <RecoilRoot initializeState={({ set }) => set(store.user, user)}>{children}</RecoilRoot>
  );

const statusOf = (
  connectionStatus: Record<string, { connectionState: string }>,
): { data: Partial<MCPConnectionStatusResponse> } => ({
  data: {
    success: true,
    connectionStatus: connectionStatus as MCPConnectionStatusResponse['connectionStatus'],
  },
});

/** Fork (snotra): a saved sign-in button goes away once the server reports the user connected. */
describe('useMCPServerConnected', () => {
  beforeEach(() => {
    mockUseMCPConnectionStatusQuery.mockReset();
    mockUseMCPConnectionStatusQuery.mockReturnValue({ data: undefined });
  });

  it('reports a server the status lists as connected', () => {
    mockUseMCPConnectionStatusQuery.mockReturnValue(
      statusOf({ 'canvas-drop': { connectionState: 'connected' } }),
    );

    const { result } = renderHook(() => useMCPServerConnected('canvas-drop', true), {
      wrapper: withUser(signedInUser),
    });

    expect(result.current).toBe(true);
    expect(mockUseMCPConnectionStatusQuery).toHaveBeenCalledWith({ enabled: true });
  });

  it('matches the server by the name tool keys use', () => {
    mockUseMCPConnectionStatusQuery.mockReturnValue(
      statusOf({ 'Canvas Drop': { connectionState: 'connected' } }),
    );

    const { result } = renderHook(() => useMCPServerConnected('Canvas_Drop', true), {
      wrapper: withUser(signedInUser),
    });

    expect(result.current).toBe(true);
  });

  it('does not report a server still waiting for its sign-in', () => {
    mockUseMCPConnectionStatusQuery.mockReturnValue(
      statusOf({ 'canvas-drop': { connectionState: 'disconnected' } }),
    );

    const { result } = renderHook(() => useMCPServerConnected('canvas-drop', true), {
      wrapper: withUser(signedInUser),
    });

    expect(result.current).toBe(false);
  });

  it('asks nothing while no prompt is open, or for a signed-out viewer of a shared link', () => {
    renderHook(() => useMCPServerConnected('canvas-drop', false), {
      wrapper: withUser(signedInUser),
    });
    renderHook(() => useMCPServerConnected('canvas-drop', true), { wrapper: withUser(undefined) });

    expect(mockUseMCPConnectionStatusQuery.mock.calls).toEqual([
      [{ enabled: false }],
      [{ enabled: false }],
    ]);
  });

  it('is what the app hands the tool card to ask about a server', () => {
    const { result } = renderHook(() => appMessagePartsHost.useToolCallChrome(), {
      wrapper: withUser(signedInUser),
    });

    expect(result.current.useMCPServerConnected).toBe(useMCPServerConnected);
  });
});
