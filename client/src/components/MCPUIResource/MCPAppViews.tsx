import React, {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@librechat/client';
import type { TAttachment, UIResource } from 'librechat-data-provider';
import type { MCPAppResourceOccurrence } from '~/utils/mcpApps';
import { useAutoOpenInPanel, useMCPAppPanel, useRegisterAppPage } from './mcpAppPanel'; // fork (snotra)
import { useMCPAppsHost, useMCPAppViewAtCapacity } from '~/Providers/MCPAppsPolicyContext';
import { selectToolCallUIResources, getInlineResourceHtml } from '~/utils/mcpApps';
import { useIsMessagesViewReadOnly } from '~/Providers/MessagesViewContext';
import { lazyWithRecovery } from '~/lib/assets/lazy';
import { MCPAppLoading } from './MCPAppFrame';
import { useLocalize } from '~/hooks';

const DEFAULT_APP_VIEW_HEIGHT = 320;

const BridgedAppFrame = lazyWithRecovery(() => import('./Bridge'));

/**
 * Same box the opened view occupies before its app reports a size, so the swap does not move
 * anything. It is silent: the frame that replaces it announces the same loading through its own
 * status, so a live region here would announce it twice.
 */
function BridgeLoading() {
  return (
    <div
      className="relative my-2 overflow-hidden"
      style={{ height: DEFAULT_APP_VIEW_HEIGHT, maxWidth: '100%' }}
    >
      <MCPAppLoading spinner live={false} />
    </div>
  );
}

function CapacityNotice() {
  const localize = useLocalize();
  return useMCPAppViewAtCapacity() ? (
    <span role="alert">{localize('com_ui_mcp_app_at_capacity')}</span>
  ) : null;
}

/**
 * Attachments rendered by a stable ancestor. Presentation components may still receive those
 * attachments for files, search rows, and outcome metadata; only their duplicate App view stands
 * down. Object identity keeps independently owned nested attachments visible.
 */
export const MCPAppSuppressionContext = React.createContext<ReadonlySet<TAttachment> | null>(null);

/** Fork (snotra): moves the app to the artifacts pane; the thread keeps a card. */
function MoveToPanelButton({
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

function ActiveMCPAppView({
  app,
  userId,
  close,
  closeButtonRef,
  openButtonRef,
  ordinal,
  moveToPanel,
}: {
  app: UIResource;
  userId: string;
  close: (restoreFocus?: boolean) => void;
  closeButtonRef: React.RefObject<HTMLButtonElement>;
  openButtonRef: React.RefObject<HTMLButtonElement>;
  ordinal: number;
  moveToPanel: (() => void) | null;
}) {
  const localize = useLocalize();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        ref={closeButtonRef}
        onClick={() => close()}
        aria-label={localize('com_ui_mcp_app_close_named', { 0: app.toolName, 1: String(ordinal) })}
      >
        {localize('com_ui_mcp_app_close')}
      </Button>
      {moveToPanel && <MoveToPanelButton app={app} ordinal={ordinal} onClick={moveToPanel} />}
      <Suspense fallback={<BridgeLoading />}>
        <BridgedAppFrame
          app={app}
          userId={userId}
          close={close}
          closeButtonRef={closeButtonRef}
          openButtonRef={openButtonRef}
          defaultHeight={DEFAULT_APP_VIEW_HEIGHT}
        />
      </Suspense>
    </>
  );
}

const MCPAppView = React.memo(function MCPAppView({
  app,
  appKey,
  userId,
  ordinal,
}: {
  app: UIResource;
  appKey: string;
  userId: string;
  ordinal: number;
}) {
  const localize = useLocalize();
  const { reserveView, releaseView } = useMCPAppsHost();
  const readOnly = useIsMessagesViewReadOnly();
  const unavailable = readOnly && !getInlineResourceHtml(app);
  const viewKey = useId();
  const [opened, setOpened] = useState(false);
  const [atCapacity, setAtCapacity] = useState(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterTransition = useRef<'open' | 'close' | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterTransition.current;
    if (!target) return;
    const button = target === 'open' ? openButtonRef.current : closeButtonRef.current;
    if (button) {
      focusAfterTransition.current = null;
      button.focus();
    }
  }, [opened]);
  useEffect(() => {
    if (unavailable) {
      releaseView(viewKey);
      setOpened(false);
    }
  }, [unavailable, releaseView, viewKey]);
  const close = useCallback(
    (restoreFocus = true) => {
      focusAfterTransition.current = restoreFocus ? 'open' : null;
      releaseView(viewKey);
      setOpened(false);
      setAtCapacity(false);
    },
    [releaseView, viewKey],
  );
  useEffect(
    () => () => {
      releaseView(viewKey);
    },
    [releaseView, viewKey],
  );
  const open = useCallback(() => {
    if (unavailable) return;
    const reserved = reserveView(viewKey);
    if (!reserved) {
      setAtCapacity(true);
      return;
    }
    focusAfterTransition.current = 'close';
    setAtCapacity(false);
    setOpened(true);
  }, [unavailable, reserveView, viewKey]);
  /* Fork (snotra): one live frame per app. Moving to the pane closes the thread view first, so
   * its slot is free for the pane; bringing it back opens it here once the pane has let go. */
  const panel = useMCPAppPanel();
  const inPanel = panel != null && panel.shownKey === appKey;
  const [returnPending, setReturnPending] = useState(false);
  const moveToPanel = useCallback(() => {
    if (panel == null) return;
    releaseView(viewKey);
    setOpened(false);
    setAtCapacity(false);
    panel.show(appKey, app, !readOnly); // fork (snotra)
  }, [panel, releaseView, viewKey, appKey, app, readOnly]); // fork (snotra)
  useAutoOpenInPanel(app, panel != null && !unavailable ? moveToPanel : null); // fork (snotra)
  useRegisterAppPage(appKey, app, !readOnly); // fork (snotra)
  useEffect(() => {
    if (returnPending && !inPanel) {
      setReturnPending(false);
      open();
    }
  }, [returnPending, inPanel, open]);
  if (unavailable) {
    return (
      <div
        className="border-border-light bg-surface-secondary text-text-secondary my-2 rounded-lg border px-4 py-3 text-sm"
        data-mcp-app-view={app.toolName}
      >
        {localize('com_ui_mcp_app_shared_unavailable')}
      </div>
    );
  }
  if (inPanel) {
    return (
      <div className="my-2" data-mcp-app-view={app.toolName}>
        <div className="border-border-light bg-surface-secondary text-text-secondary flex min-h-16 items-center gap-3 rounded-lg border px-4 py-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{app.toolName}</span>
          <span>{localize('com_ui_mcp_app_in_panel')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setReturnPending(true);
              panel.hide();
            }}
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
  return (
    <div className="my-2" data-mcp-app-view={app.toolName}>
      {opened ? (
        <ActiveMCPAppView
          app={app}
          userId={userId}
          close={close}
          closeButtonRef={closeButtonRef}
          openButtonRef={openButtonRef}
          ordinal={ordinal}
          moveToPanel={panel != null ? moveToPanel : null}
        />
      ) : (
        <div className="border-border-light bg-surface-secondary text-text-secondary flex min-h-16 items-center gap-3 rounded-lg border px-4 py-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{app.toolName}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            ref={openButtonRef}
            onClick={open}
            aria-label={localize('com_ui_mcp_app_open_named', {
              0: app.toolName,
              1: String(ordinal),
            })}
          >
            {localize('com_ui_mcp_app_open')}
          </Button>
          {panel != null && <MoveToPanelButton app={app} ordinal={ordinal} onClick={moveToPanel} />}
          {atCapacity && <CapacityNotice />}
        </div>
      )}
    </div>
  );
});

export function MCPAppViews({
  attachments,
  resources,
  ordinalStart = 1,
}: {
  attachments?: TAttachment[];
  resources?: MCPAppResourceOccurrence[];
  ordinalStart?: number;
}) {
  const suppressedAttachments = React.useContext(MCPAppSuppressionContext);
  const { policy, userId } = useMCPAppsHost();
  const visibleAttachments = useMemo(
    () =>
      suppressedAttachments == null
        ? attachments
        : attachments?.filter((attachment) => !suppressedAttachments.has(attachment)),
    [attachments, suppressedAttachments],
  );
  const apps = useMemo(
    () =>
      resources?.filter(({ attachment }) => !suppressedAttachments?.has(attachment)) ??
      selectToolCallUIResources(visibleAttachments),
    [resources, suppressedAttachments, visibleAttachments],
  );

  if (!policy.enabled || !userId || apps.length === 0) {
    return null;
  }

  return (
    <>
      {apps.map(({ key, resource }, index) => (
        <MCPAppView
          key={JSON.stringify([userId, key])}
          appKey={JSON.stringify([userId, key])}
          app={resource}
          userId={userId}
          ordinal={ordinalStart + index}
        />
      ))}
    </>
  );
}
