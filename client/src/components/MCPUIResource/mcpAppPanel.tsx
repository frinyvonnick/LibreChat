import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { atom, useAtom, useStore } from 'jotai';
import { useRecoilValue, useResetRecoilState, useSetRecoilState } from 'recoil';
import type { UIResource } from 'librechat-data-provider';
import { hasDedicatedSandbox, useDedicatedSandboxes } from './mcpAppSandboxes';
import { MCP_APP_ARTIFACT_ID, MCP_APP_ARTIFACT_TYPE } from './mcpAppArtifact';
import { opensOnItsOwn } from '~/snotra/pageAccess'; // fork (snotra)
import { useMessageContext } from '~/Providers/MessageContext';
import { readMCPResource } from '~/utils/mcpApps';
import store from '~/store';

/**
 * Fork (snotra): an MCP App of the thread moves to the artifacts pane, like a canvas-drop page.
 *
 * The pane holds one app at a time, under one artifact id, so a new move replaces the previous
 * app. The artifact stores only the key of the app's view; the resource itself, the snapshot kept
 * in the message, stays in memory here, handed over by the thread card. An artifact of this type
 * that no card handed over (a message can declare one in its text) shows nothing.
 */

/** `interactive`: the App left a live thread, so the pane keeps its live actions. */
type MovedApp = { appKey: string; resource: UIResource; interactive?: boolean };

const movedAppAtom = atom<MovedApp | null>(null);
/** Servers whose Apps stay in the thread: the person closed the pane on one of them. */
const suppressedServersAtom = atom<ReadonlySet<string>>(new Set<string>());
/** The key of the App leaving the pane for the thread, where its card reopens it. */
const returningKeyAtom = atom<string | null>(null);

/** How long an App sent back to the thread waits for its card to reopen it; past that it is dropped. */
export const RETURNING_APP_MAX_AGE_MS = 5_000;
/** The latest App of the conversation naming each page, by the page's origin. */
const appPagesAtom = atom<Readonly<Record<string, MovedApp>>>({});

type MCPAppPanelValue = {
  /** The key of the app the pane shows, or null while it shows none. */
  shownKey: string | null;
  show: (appKey: string, resource: UIResource, interactive?: boolean) => void;
  hide: () => void;
  /** Closes the pane and reopens its App in the thread, from its card or from the App itself. */
  bringBack: () => void;
  /** The key of the App `bringBack` sends to the thread, until its card reopens it. */
  returningKey: string | null;
  /** Called by the card once it reopened the App. */
  returned: () => void;
  /** Whether the Apps of this server stay in the thread instead of opening on their own. */
  isSuppressed: (serverName: string | undefined) => boolean;
  /** Records that this App shows the page at `pageUrl`. */
  registerPage: (
    pageUrl: string,
    appKey: string,
    resource: UIResource,
    interactive?: boolean,
  ) => void;
  /** The latest App showing the page `href` belongs to, or null. */
  findPage: (href: string) => MovedApp | null;
};

/** `http(s)` origin of an address, or null. */
function readOrigin(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The display mode the App's `ui://` resource asks for: `_meta.ui.preferredDisplayMode` of the
 * content at `uri` in a `resources/read` result. Claude's key, outside the MCP Apps spec.
 */
export function readPreferredDisplayMode(result: unknown, uri: string): string | undefined {
  const contents = (result as { contents?: unknown } | null)?.contents;
  if (!Array.isArray(contents)) {
    return undefined;
  }
  const item = contents.find(
    (content) => content != null && (content as { uri?: unknown }).uri === uri,
  ) as { _meta?: { ui?: { preferredDisplayMode?: unknown } } } | undefined;
  const mode = item?._meta?.ui?.preferredDisplayMode;
  return typeof mode === 'string' ? mode : undefined;
}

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
  const [suppressed, setSuppressed] = useAtom(suppressedServersAtom);
  const [returningKey, setReturningKey] = useAtom(returningKeyAtom);
  const jotaiStore = useStore();

  /* Set by `bringBack` before the pane closes, which Recoil and Jotai may commit apart. */
  const sendingBack = useRef(false);

  const show = useCallback(
    (appKey: string, resource: UIResource, interactive = false) => {
      sendingBack.current = false;
      /* Opening an App of a server is what lifts its suppression, as in Claude. */
      if (resource.serverName != null) {
        const serverName = resource.serverName;
        setSuppressed((previous) => {
          if (!previous.has(serverName)) return previous;
          const next = new Set(previous);
          next.delete(serverName);
          return next;
        });
      }
      setReturningKey(null);
      setMoved({ appKey, resource, interactive });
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
    [setMoved, setSuppressed, setReturningKey, setArtifacts, setCurrentArtifactId, setVisible],
  );

  const hide = useCallback(() => {
    resetCurrentArtifactId();
    setVisible(false);
  }, [resetCurrentArtifactId, setVisible]);

  const shownKey =
    visible && currentArtifactId === MCP_APP_ARTIFACT_ID ? (moved?.appKey ?? null) : null;

  const bringBack = useCallback(() => {
    sendingBack.current = true;
    setReturningKey(shownKey);
    hide();
  }, [shownKey, setReturningKey, hide]);
  const returned = useCallback(() => setReturningKey(null), [setReturningKey]);
  useEffect(() => {
    if (returningKey == null) return;
    const timer = setTimeout(() => setReturningKey(null), RETURNING_APP_MAX_AGE_MS);
    return () => clearTimeout(timer);
  }, [returningKey, setReturningKey]);

  /* The pane closing while it shows an App suppresses that App's server; showing something else
   * in the pane, or sending the App back to the thread, does not. */
  const shownServer = useRef<string | null>(null);
  useEffect(() => {
    const previous = shownServer.current;
    shownServer.current = shownKey != null ? (moved?.resource.serverName ?? null) : null;
    if (previous != null && !visible) {
      if (!sendingBack.current) {
        setSuppressed((servers) =>
          servers.has(previous) ? servers : new Set(servers).add(previous),
        );
      }
      sendingBack.current = false;
    }
  }, [shownKey, visible, moved, setSuppressed]);

  const isSuppressed = useCallback(
    (serverName: string | undefined) => serverName != null && suppressed.has(serverName),
    [suppressed],
  );
  const registerPage = useCallback(
    (pageUrl: string, appKey: string, resource: UIResource, interactive = false) => {
      const origin = readOrigin(pageUrl);
      if (origin == null) return;
      jotaiStore.set(appPagesAtom, (pages) => ({
        ...pages,
        [origin]: { appKey, resource, interactive },
      }));
    },
    [jotaiStore],
  );
  const findPage = useCallback(
    (href: string) => {
      const origin = readOrigin(href);
      return origin != null ? (jotaiStore.get(appPagesAtom)[origin] ?? null) : null;
    },
    [jotaiStore],
  );
  const value = useMemo(
    () => ({
      shownKey,
      show,
      hide,
      bringBack,
      returningKey,
      returned,
      isSuppressed,
      registerPage,
      findPage,
    }),
    [shownKey, show, hide, bringBack, returningKey, returned, isSuppressed, registerPage, findPage],
  );

  return <MCPAppPanelContext.Provider value={value}>{children}</MCPAppPanelContext.Provider>;
}

export function useMCPAppPanel(): MCPAppPanelValue | null {
  return useContext(MCPAppPanelContext);
}

/** The app handed over for the pane's app artifact, or null if no card handed it over. */
export function useMovedMCPAppEntry(content: string | undefined): MovedApp | null {
  const [moved] = useAtom(movedAppAtom);
  let appKey: unknown = null;
  try {
    appKey = JSON.parse(content ?? '')?.appKey;
  } catch {
    return null;
  }
  return moved != null && typeof appKey === 'string' && moved.appKey === appKey ? moved : null;
}

/** The resource handed over for the pane's app artifact, or null if no card handed it over. */
export function useMovedMCPApp(content: string | undefined): UIResource | null {
  return useMovedMCPAppEntry(content)?.resource ?? null;
}

/**
 * Fork (snotra): an App that arrives during the reply and whose `ui://` resource asks
 * `preferredDisplayMode: "fullscreen"` moves to the pane on its own, once, unless its tool call
 * failed or the person closed the pane on an App of its server. Reading the resource opens no
 * approval: only App tool calls do.
 */
export function useAutoOpenInPanel(app: UIResource, moveToPanel: (() => void) | null) {
  const { isSubmitting } = useMessageContext();
  const panel = useMCPAppPanel();
  const mountedDuringReply = useRef(isSubmitting === true);
  const tried = useRef(false);
  const latest = useRef({ panel, moveToPanel });
  latest.current = { panel, moveToPanel };

  useEffect(() => {
    const { serverName, serverBinding, uri } = app;
    if (
      tried.current ||
      !mountedDuringReply.current ||
      latest.current.moveToPanel == null ||
      app.isError === true ||
      !opensOnItsOwn(app) || // fork (snotra): a page of the person's own or shared with them
      serverName == null ||
      serverBinding == null ||
      latest.current.panel?.isSuppressed(serverName) !== false
    ) {
      return;
    }
    tried.current = true;
    let mounted = true;
    readMCPResource(serverName, serverBinding, uri)
      .then((result) => {
        const { panel: current, moveToPanel: move } = latest.current;
        if (
          mounted &&
          readPreferredDisplayMode(result, uri) === 'fullscreen' &&
          current?.isSuppressed(serverName) === false
        ) {
          move?.();
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [app]);
}

/**
 * Fork (snotra): an App naming the page it shows (`structuredContent.url`) is found by it, when
 * its server has a sandbox host of its own: any other server could name a page to take its link.
 */
export function useRegisterAppPage(appKey: string, app: UIResource, interactive: boolean) {
  const panel = useMCPAppPanel();
  const registerPage = panel?.registerPage;
  const dedicated = hasDedicatedSandbox(app.serverName, useDedicatedSandboxes());
  const pageUrl = (app.structuredContent as { url?: unknown } | undefined)?.url;
  useEffect(() => {
    if (registerPage != null && dedicated && typeof pageUrl === 'string') {
      registerPage(pageUrl, appKey, app, interactive);
    }
  }, [registerPage, dedicated, pageUrl, appKey, app, interactive]);
}
