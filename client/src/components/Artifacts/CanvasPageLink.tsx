import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { ExternalLink } from 'lucide-react';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useReinitializeMCPServerMutation } from 'librechat-data-provider/react-query';
import type { CanvasPage } from './canvasDropTools';
import type { Artifact } from '~/common';
import {
  CANVAS_DROP_SERVER_NAME,
  CANVAS_PAGE_ARTIFACT_TYPE,
  canvasPageArtifactId,
  findCanvasPageArtifactId,
  readCanvasDropErrorCode,
  readResolvedCanvasPage,
  readPageUrl,
} from './canvasDropTools';
import { a as PlainAnchor } from '~/components/Chat/Messages/Content/MarkdownComponents';
import { useMessagePartsHost } from '~/Providers/MessagePartsHostContext';
import useCanvasDropPageBaseHost from './useCanvasDropPageBaseHost';
import { useMCPAppPanel } from '~/components/MCPUIResource/mcpAppPanel';
import { useLocalize } from '~/hooks';
import store from '~/store';

type AnchorProps = { href: string; children: React.ReactNode };

/** Where the link stands: a page found, a sign-in to renew, or a page the server cannot name. */
type LinkStatus = 'idle' | 'resolving' | 'reauth' | 'failed';

/**
 * Fork (snotra): the link of a reply to a canvas-drop page, as a button that opens the page in
 * the side panel like its page card, followed by a link that opens it in a tab.
 *
 * The canvas-drop MCP App of the conversation that shows the page reopens in the pane first.
 * Otherwise a page a card of the conversation registered opens at once. Any other page is first named by
 * `POST /api/canvas-drop/resolve-page`, then registered as the card would and opened; the
 * answer is kept, so a later click does not ask again. A page the server cannot name turns the
 * button back into a plain link; a sign-in to renew offers to reconnect canvas-drop, like the
 * panel does.
 */
function CanvasPageHostLink({ href, children, baseHost }: AnchorProps & { baseHost: string }) {
  const localize = useLocalize();
  const { useMessage, useArtifactPanel } = useMessagePartsHost();
  const { messageId } = useMessage();
  const artifacts = useRecoilValue(store.artifactsState);
  const knownArtifactId = useMemo(
    () => findCanvasPageArtifactId(href, artifacts, baseHost),
    [href, artifacts, baseHost],
  );
  const [resolved, setResolved] = useState<CanvasPage | null>(null);
  const [status, setStatus] = useState<LinkStatus>('idle');
  const artifactId =
    knownArtifactId ?? (resolved != null ? canvasPageArtifactId(resolved.canvasId) : '');
  const { register, open } = useArtifactPanel(artifactId);
  const { mutateAsync: reinitialize } = useReinitializeMCPServerMutation();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const showPage = useCallback(
    (page: CanvasPage) => {
      const id = canvasPageArtifactId(page.canvasId);
      const artifact: Artifact = {
        id,
        type: CANVAS_PAGE_ARTIFACT_TYPE,
        title: page.url != null ? new URL(page.url).hostname.split('.')[0] : id,
        content: JSON.stringify({ canvasId: page.canvasId, url: page.url }),
        messageId: messageId || undefined,
        lastUpdateTime: Date.now(),
      };
      register(artifact);
      open(id);
    },
    [messageId, register, open],
  );

  const panel = useMCPAppPanel();

  const onOpen = useCallback(async () => {
    /* The canvas-drop MCP App that shows this page, when the conversation has one, reopens in
     * the pane with a fresh link. */
    const app = panel?.findPage(href);
    if (app != null) {
      panel?.show(app.appKey, app.resource, app.interactive);
      return;
    }
    if (knownArtifactId != null) {
      open(knownArtifactId);
      return;
    }
    if (resolved != null) {
      showPage(resolved);
      return;
    }
    setStatus('resolving');
    try {
      const answer = await request.post(`${apiBaseUrl()}/api/canvas-drop/resolve-page`, {
        pageUrl: href,
      });
      if (!mounted.current) {
        return;
      }
      const page = readResolvedCanvasPage(answer, href, baseHost);
      if (page == null) {
        setStatus('failed');
        return;
      }
      setResolved(page);
      setStatus('idle');
      showPage(page);
    } catch (error) {
      if (mounted.current) {
        setStatus(readCanvasDropErrorCode(error) === 'MCP_REAUTH_REQUIRED' ? 'reauth' : 'failed');
      }
    }
  }, [panel, knownArtifactId, resolved, href, baseHost, open, showPage]);

  const reconnect = useCallback(async () => {
    const response = await reinitialize(CANVAS_DROP_SERVER_NAME);
    if (response?.oauthUrl) {
      window.open(response.oauthUrl, '_blank', 'noopener,noreferrer');
    }
    if (mounted.current) {
      setStatus('idle');
    }
  }, [reinitialize]);

  if (status === 'failed') {
    return <PlainAnchor href={href}>{children}</PlainAnchor>;
  }

  /* Named after the page, so several pages in one paragraph give distinct tab links. */
  const openTabLabel = `${localize('com_ui_canvas_page_open_tab')}: ${new URL(href).hostname}`;
  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        aria-busy={status === 'resolving'}
        className="text-link-prose inline cursor-pointer bg-transparent p-0 text-start font-medium underline"
      >
        {children}
      </button>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={openTabLabel}
        title={openTabLabel}
        className="ms-1 inline-flex align-middle"
      >
        <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
      {status === 'reauth' && (
        <button
          type="button"
          onClick={reconnect}
          className="ms-1 inline cursor-pointer bg-transparent p-0 text-sm underline"
        >
          {localize('com_ui_canvas_page_reconnect')}
        </button>
      )}
    </>
  );
}

/**
 * Fork (snotra): the markdown anchor of a reply. A link to a page on the canvas-drop page host
 * becomes a button to the panel; every other link stays the upstream anchor.
 */
export const CanvasPageAnchor: React.ElementType = memo(function CanvasPageAnchor({
  href,
  children,
}: AnchorProps) {
  const baseHost = useCanvasDropPageBaseHost();
  if (readPageUrl(href, baseHost) == null) {
    return <PlainAnchor href={href}>{children}</PlainAnchor>;
  }
  return (
    <CanvasPageHostLink href={href} baseHost={baseHost}>
      {children}
    </CanvasPageHostLink>
  );
});
CanvasPageAnchor.displayName = 'CanvasPageAnchor';
