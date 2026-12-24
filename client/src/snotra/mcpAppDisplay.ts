import { createContext, createElement, useCallback, useContext, useMemo, useRef } from 'react';
import type { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge';
import type { UIResource } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import { useMCPAppPanel } from '~/components/MCPUIResource/mcpAppPanel';

/**
 * Fork (snotra): the display mode an MCP App view has, and what the host does when the App asks
 * for another one (`ui/request-display-mode` of the MCP Apps spec).
 *
 * LibreChat has two places for a view: inline in the thread, and the artifacts pane, which plays
 * the part of fullscreen. An App that asks for fullscreen (Excalidraw's « Edit ») moves to the
 * pane; in the pane, asking for inline brings it back to the thread. Where the view cannot move
 * (no pane host, a shared conversation, a server the person closed the pane on), the host
 * answers the mode the view keeps, as the spec asks, and changes nothing.
 *
 * An App cannot move on its own: fullscreen needs a gesture of the person in its frame, and no
 * App goes fullscreen within `APP_MOVE_COOLDOWN_MS` of the last move, so no round trip can loop.
 * Going back to the thread needs neither gesture nor wait (Escape gives the page no activation).
 *
 * `useAppBridge` calls `adaptBridge` once, right after building its bridge; the surface comes from
 * `MCPAppSurfaceContext`, provided by the thread view and by the pane.
 */

/** How long after an App moved no App may go fullscreen. */
export const APP_MOVE_COOLDOWN_MS = 2_000;

export type MCPAppDisplayMode = 'inline' | 'fullscreen';

export type MCPAppSurface = {
  /** The view fills the artifacts pane. */
  inPane: boolean;
  /** Moves the view to the other place: to the pane from the thread, back to the thread from the pane. */
  move?: () => void;
};

type RequestState = { gesture: boolean; sinceLastMoveMs: number };

export function displayModeOf(surface: MCPAppSurface): MCPAppDisplayMode {
  return surface.inPane ? 'fullscreen' : 'inline';
}

export function availableDisplayModes(surface: MCPAppSurface): MCPAppDisplayMode[] {
  return surface.move != null ? ['inline', 'fullscreen'] : [displayModeOf(surface)];
}

/**
 * The mode the view will have, to answer the App with. The move runs after the answer, through
 * `schedule`: it unmounts the view that asked, whose bridge must still send the answer.
 */
export function answerDisplayModeRequest(
  requested: string,
  surface: MCPAppSurface,
  { gesture, sinceLastMoveMs }: RequestState,
  schedule: (task: () => void) => void = (task) => setTimeout(task, 0),
): MCPAppDisplayMode {
  const current = displayModeOf(surface);
  const move = surface.move;
  if (
    move == null ||
    requested === current ||
    (requested !== 'inline' && requested !== 'fullscreen') ||
    (requested === 'fullscreen' && (!gesture || sinceLastMoveMs < APP_MOVE_COOLDOWN_MS))
  ) {
    return current;
  }
  schedule(move);
  return requested;
}

/**
 * The container the host announces: in the pane the view has a fixed height, the pane's; in the
 * thread it grows with its content up to `maxHeight`. The width is the host's in both places.
 */
export function containerDimensions(
  rect: { width: number; height: number },
  surface: MCPAppSurface,
  maxHeight: number,
): { width: number; height: number } | { width: number; maxHeight: number } {
  const width = Math.round(rect.width);
  return surface.inPane ? { width, height: Math.round(rect.height) } : { width, maxHeight };
}

/**
 * Whether the person just acted in the App frame: the page focus is on the frame and the page has
 * the browser's transient user activation, which a click in a cross-origin child frame gives its
 * ancestors. Focus alone proves nothing: an App can focus itself. Without `userActivation` the
 * browser cannot tell, and the answer is no.
 */
export function hasRecentGesture(
  frame: Element,
  { activeElement, activationActive }: { activeElement: Element | null; activationActive: boolean },
): boolean {
  return activeElement === frame && activationActive;
}

/** When an App last moved, for every view of the page: a move remounts the view elsewhere. */
let lastAppMoveAt = -Infinity;

type HostContext = Record<string, unknown>;

/**
 * Adapts a freshly built bridge to its surface: the initial context (changed in place, before the
 * App reads it at initialize), every later context, the pane height, the answer to
 * `ui/request-display-mode`, and the fullscreen notice of a pane App once it is up (some Apps,
 * Excalidraw, read the mode only from a change). Closing the bridge lets go of the page.
 */
export function adaptBridge(
  bridge: AppBridge,
  iframe: HTMLIFrameElement,
  initialContext: HostContext,
  maxHeight: number,
  getSurface: () => MCPAppSurface,
): void {
  const adapt = (context: HostContext): HostContext => {
    const surface = getSurface();
    return {
      ...context,
      displayMode: displayModeOf(surface),
      availableDisplayModes: availableDisplayModes(surface),
      containerDimensions: containerDimensions(iframe.getBoundingClientRect(), surface, maxHeight),
    };
  };
  Object.assign(initialContext, adapt(initialContext));
  let latest = initialContext;
  const setHostContext = bridge.setHostContext.bind(bridge);
  bridge.setHostContext = (context) => {
    latest = adapt(context as HostContext);
    setHostContext(latest as never);
  };

  const resize = new ResizeObserver(() => bridge.setHostContext(latest as never));
  resize.observe(iframe);

  bridge.onrequestdisplaymode = async ({ mode }) => {
    const surface = getSurface();
    const answer = answerDisplayModeRequest(mode, surface, {
      gesture: hasRecentGesture(iframe, {
        activeElement: document.activeElement,
        activationActive: navigator.userActivation?.isActive === true,
      }),
      sinceLastMoveMs: Date.now() - lastAppMoveAt,
    });
    if (answer !== displayModeOf(surface)) lastAppMoveAt = Date.now();
    return { mode: answer };
  };

  bridge.addEventListener('initialized', () => {
    if (getSurface().inPane) {
      void Promise.resolve(bridge.sendHostContextChange({ displayMode: 'fullscreen' })).catch(
        () => undefined,
      );
    }
  });

  const close = bridge.close.bind(bridge);
  bridge.close = () => {
    resize.disconnect();
    return close();
  };
}

/** Where the view under it is drawn; a view outside any provider sits in the thread, fixed. */
export const MCPAppSurfaceContext = createContext<MCPAppSurface>({ inPane: false });

/** The adapter `useAppBridge` calls right after building its bridge, reading the surface live. */
export function useMCPAppSurfaceAdapter() {
  const surface = useContext(MCPAppSurfaceContext);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  return useCallback(
    (bridge: AppBridge, iframe: HTMLIFrameElement, context: HostContext, maxHeight: number) =>
      adaptBridge(bridge, iframe, context, maxHeight, () => surfaceRef.current),
    [],
  );
}

/**
 * The surface of a thread view: it may move to the pane, unless no pane host is mounted or the
 * person closed the pane on an App of this server. The App's own request never lifts that refusal;
 * only the person's « Open in panel » does.
 */
export function ThreadAppSurface({
  app,
  moveToPanel,
  children,
}: {
  app: UIResource;
  moveToPanel: (() => void) | null;
  children: ReactNode;
}) {
  const panel = useMCPAppPanel();
  const suppressed = panel?.isSuppressed(app.serverName) ?? false;
  const value = useMemo<MCPAppSurface>(
    () => (moveToPanel && !suppressed ? { inPane: false, move: moveToPanel } : { inPane: false }),
    [moveToPanel, suppressed],
  );
  return createElement(MCPAppSurfaceContext.Provider, { value }, children);
}

/** The surface of the pane view: it goes back to the thread, as « Back to the conversation » does. */
export function PaneAppSurface({ children }: { children: ReactNode }) {
  const panel = useMCPAppPanel();
  const bringBack = panel?.bringBack;
  const value = useMemo<MCPAppSurface>(
    () => (bringBack ? { inPane: true, move: bringBack } : { inPane: true }),
    [bringBack],
  );
  return createElement(MCPAppSurfaceContext.Provider, { value }, children);
}
