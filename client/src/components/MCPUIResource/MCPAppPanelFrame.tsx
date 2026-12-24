import { Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import type { UIResource } from 'librechat-data-provider';
import type { Artifact } from '~/common';
import { MessagesViewProvider } from '~/Providers/MessagesViewContext';
import { useMCPAppPanel, useMovedMCPAppEntry } from './mcpAppPanel';
import { useMCPAppsHost } from '~/Providers/MCPAppsPolicyContext';
import { artifactsUndocked } from '~/components/Artifacts/state';
import { PaneAppSurface } from '~/snotra/mcpAppDisplay';
import { lazyWithRecovery } from '~/lib/assets/lazy';
import { MCPAppLoading } from './MCPAppFrame';
import { useLocalize } from '~/hooks';

const BridgedAppFrame = lazyWithRecovery(() => import('./Bridge'));

const NOTICE_CLASS =
  'border-border-light bg-surface-secondary text-text-secondary m-4 rounded-lg border px-4 py-3 text-sm';

/** Kept for the bridge's sizing contract; the pane frame fills the pane whatever the app asks. */
const PANEL_DEFAULT_HEIGHT = 320;

/**
 * Fork (snotra): the app in the pane takes one of the open-view slots, like a view in the thread,
 * and gives it back when the pane closes or shows something else.
 */
function PanelApp({ resource, userId }: { resource: UIResource; userId: string }) {
  const localize = useLocalize();
  const { reserveView, releaseView } = useMCPAppsHost();
  const panel = useMCPAppPanel();
  const viewKey = useId();
  const [reserved, setReserved] = useState<boolean | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    setReserved(reserveView(viewKey));
    return () => releaseView(viewKey);
  }, [reserveView, releaseView, viewKey]);

  if (reserved === null) {
    return null;
  }
  if (!reserved) {
    return (
      <div className={NOTICE_CLASS} role="alert">
        {localize('com_ui_mcp_app_at_capacity')}
      </div>
    );
  }
  return (
    <PaneAppSurface>
      <Suspense fallback={<MCPAppLoading spinner live={false} />}>
        <BridgedAppFrame
          app={resource}
          userId={userId}
          close={() => panel?.hide()}
          closeButtonRef={closeButtonRef}
          openButtonRef={openButtonRef}
          defaultHeight={PANEL_DEFAULT_HEIGHT}
          fill
        />
      </Suspense>
    </PaneAppSurface>
  );
}

/**
 * Fork (snotra): the pane view of an MCP App moved from the thread. It draws the app from the
 * snapshot its thread card handed over, through the same bridge as the thread. The bridge listens
 * on the main window, so an undocked pane asks to be docked instead of mounting the app.
 */
export default function MCPAppPanelFrame({ artifact }: { artifact: Artifact }) {
  const localize = useLocalize();
  const moved = useMovedMCPAppEntry(artifact.content);
  const resource = moved?.resource ?? null;
  const undocked = useAtomValue(artifactsUndocked);
  const { policy, userId } = useMCPAppsHost();

  if (resource == null || !policy.enabled || !userId) {
    return null;
  }
  if (undocked) {
    return <div className={NOTICE_CLASS}>{localize('com_ui_mcp_app_panel_undocked')}</div>;
  }
  const app = <PanelApp key={artifact.content} resource={resource} userId={userId} />;
  /* An App that left a live thread keeps its live actions: the pane sits outside the messages
   * view, whose absence means read-only. */
  return moved?.interactive === true ? <MessagesViewProvider>{app}</MessagesViewProvider> : app;
}
