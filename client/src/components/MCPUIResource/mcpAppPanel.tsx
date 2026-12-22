import { createContext, useCallback, useContext, useMemo } from 'react';
import { atom, useAtom } from 'jotai';
import { useRecoilValue, useResetRecoilState, useSetRecoilState } from 'recoil';
import type { UIResource } from 'librechat-data-provider';
import { MCP_APP_ARTIFACT_ID, MCP_APP_ARTIFACT_TYPE } from './mcpAppArtifact';
import store from '~/store';

/**
 * Fork (snotra): an MCP App of the thread moves to the artifacts pane, like a canvas-drop page.
 *
 * The pane holds one app at a time, under one artifact id, so a new move replaces the previous
 * app. The artifact stores only the key of the app's view; the resource itself, the snapshot kept
 * in the message, stays in memory here, handed over by the thread card. An artifact of this type
 * that no card handed over (a message can declare one in its text) shows nothing.
 */

type MovedApp = { appKey: string; resource: UIResource };

const movedAppAtom = atom<MovedApp | null>(null);

type MCPAppPanelValue = {
  /** The key of the app the pane shows, or null while it shows none. */
  shownKey: string | null;
  show: (appKey: string, resource: UIResource) => void;
  hide: () => void;
};

const MCPAppPanelContext = createContext<MCPAppPanelValue | null>(null);

/** The pane host of MCP Apps; without it, the thread offers no move to the pane. */
export function MCPAppPanelProvider({ children }: { children: React.ReactNode }) {
  const [moved, setMoved] = useAtom(movedAppAtom);
  const visible = useRecoilValue(store.artifactsVisibility);
  const currentArtifactId = useRecoilValue(store.currentArtifactId);
  const setArtifacts = useSetRecoilState(store.artifactsState);
  const setCurrentArtifactId = useSetRecoilState(store.currentArtifactId);
  const resetCurrentArtifactId = useResetRecoilState(store.currentArtifactId);
  const setVisible = useSetRecoilState(store.artifactsVisibility);

  const show = useCallback(
    (appKey: string, resource: UIResource) => {
      setMoved({ appKey, resource });
      setArtifacts((previous) => ({
        ...(previous ?? {}),
        [MCP_APP_ARTIFACT_ID]: {
          id: MCP_APP_ARTIFACT_ID,
          type: MCP_APP_ARTIFACT_TYPE,
          title: resource.toolName ?? resource.uri,
          content: JSON.stringify({ appKey }),
          lastUpdateTime: Date.now(),
        },
      }));
      setCurrentArtifactId(MCP_APP_ARTIFACT_ID);
      setVisible(true);
    },
    [setMoved, setArtifacts, setCurrentArtifactId, setVisible],
  );

  const hide = useCallback(() => {
    resetCurrentArtifactId();
    setVisible(false);
  }, [resetCurrentArtifactId, setVisible]);

  const shownKey =
    visible && currentArtifactId === MCP_APP_ARTIFACT_ID ? (moved?.appKey ?? null) : null;
  const value = useMemo(() => ({ shownKey, show, hide }), [shownKey, show, hide]);

  return <MCPAppPanelContext.Provider value={value}>{children}</MCPAppPanelContext.Provider>;
}

export function useMCPAppPanel(): MCPAppPanelValue | null {
  return useContext(MCPAppPanelContext);
}

/** The resource handed over for the pane's app artifact, or null if no card handed it over. */
export function useMovedMCPApp(content: string | undefined): UIResource | null {
  const [moved] = useAtom(movedAppAtom);
  let appKey: unknown = null;
  try {
    appKey = JSON.parse(content ?? '')?.appKey;
  } catch {
    return null;
  }
  return moved != null && typeof appKey === 'string' && moved.appKey === appKey
    ? moved.resource
    : null;
}
