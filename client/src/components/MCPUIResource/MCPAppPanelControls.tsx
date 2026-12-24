import { useCallback, useEffect, useRef } from 'react';
import { Button } from '@librechat/client';
import type { UIResource } from 'librechat-data-provider';
import { useAutoOpenInPanel, useMCPAppPanel, useRegisterAppPage } from './mcpAppPanel';
import { useLocalize } from '~/hooks';

/**
 * Fork (snotra): what a thread view of an MCP App needs to move to the artifacts pane and back.
 * `MCPAppViews` calls the hook once per view and draws the two controls; the rest stays here.
 *
 * One live frame per app: moving to the pane closes the thread view first, so its open-view slot
 * is free for the pane; bringing it back reopens it here once the pane has let go.
 */
export function useMCPAppPanelMove({
  app,
  appKey,
  leaveThread,
  open,
  interactive,
  unavailable,
}: {
  app: UIResource;
  appKey: string;
  /** Closes the thread view and gives back its open-view slot, without moving focus. */
  leaveThread: () => void;
  /** Opens the thread view, as its « Open » button does. */
  open: () => void;
  /** The view comes from a live thread: the pane keeps its actions, else it stays read-only. */
  interactive: boolean;
  /** The view cannot run here (a read-only view without the app's inline page). */
  unavailable: boolean;
}): { inPanel: boolean; moveToPanel: (() => void) | null; bringBack: () => void } {
  const panel = useMCPAppPanel();
  const inPanel = panel != null && panel.shownKey === appKey;
  const openRef = useRef(open);
  openRef.current = open;

  const moveToPanel = useCallback(() => {
    if (panel == null) return;
    leaveThread();
    panel.show(appKey, app, interactive);
  }, [panel, leaveThread, appKey, app, interactive]);
  useAutoOpenInPanel(app, panel != null && !unavailable ? moveToPanel : null);
  useRegisterAppPage(appKey, app, interactive);

  /* The pane sends the App back, from this card or from the App asking for inline: the card that
   * owns it reopens it here once the pane has let go. */
  const bringBack = useCallback(() => panel?.bringBack(), [panel]);
  const returning = panel != null && panel.returningKey === appKey;
  const returned = panel?.returned;

  useEffect(() => {
    if (returning && !inPanel) {
      returned?.();
      openRef.current();
    }
  }, [returning, inPanel, returned]);

  return { inPanel, moveToPanel: panel != null ? moveToPanel : null, bringBack };
}

/** Moves the app to the artifacts pane; the thread keeps a card. */
export function MoveToPanelButton({
  app,
  ordinal,
  onClick,
}: {
  app: UIResource;
  ordinal: number;
  onClick: () => void;
}) {
  const localize = useLocalize();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="ms-2"
      onClick={onClick}
      aria-label={localize('com_ui_mcp_app_open_in_panel_named', {
        0: app.toolName,
        1: String(ordinal),
      })}
    >
      {localize('com_ui_mcp_app_open_in_panel')}
    </Button>
  );
}

/** The card the thread keeps while the app is in the pane. */
export function MCPAppInPanelCard({
  app,
  ordinal,
  onBringBack,
}: {
  app: UIResource;
  ordinal: number;
  onBringBack: () => void;
}) {
  const localize = useLocalize();
  return (
    <div className="my-2" data-mcp-app-view={app.toolName}>
      <div className="border-border-light bg-surface-secondary text-text-secondary flex min-h-16 items-center gap-3 rounded-lg border px-4 py-3 text-sm">
        <span className="min-w-0 flex-1 truncate">{app.toolName}</span>
        <span>{localize('com_ui_mcp_app_in_panel')}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onBringBack}
          aria-label={localize('com_ui_mcp_app_back_to_thread_named', {
            0: app.toolName,
            1: String(ordinal),
          })}
        >
          {localize('com_ui_mcp_app_back_to_thread')}
        </Button>
      </div>
    </div>
  );
}
