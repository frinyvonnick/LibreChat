import React, { memo, useCallback } from 'react';
import { ExternalLink } from 'lucide-react';
import { markdownElements } from '@librechat/chat/components';
import { useMCPAppPanel } from '~/components/MCPUIResource/mcpAppPanel';
import useCanvasDropPageBaseHost from './useCanvasDropPageBaseHost';
import { readPageUrl } from './canvasDropTools';
import { useLocalize } from '~/hooks';

const PlainAnchor = markdownElements.a;

type AnchorProps = { href: string; children: React.ReactNode };

/**
 * Fork (snotra): the link of a reply to a canvas-drop page. A click reopens in the pane the
 * canvas-drop MCP App of the conversation that shows the page; when none does (a conversation
 * older than the App), the link opens the page in a new tab. The icon after it always opens the
 * tab.
 */
function CanvasPageHostLink({ href, children }: AnchorProps) {
  const localize = useLocalize();
  const panel = useMCPAppPanel();

  const onClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      const app = panel?.findPage(href);
      if (app == null) {
        return;
      }
      event.preventDefault();
      panel?.show(app.appKey, app.resource, app.interactive);
    },
    [panel, href],
  );

  /* Named after the page, so several pages in one paragraph give distinct tab links. */
  const openTabLabel = `${localize('com_ui_canvas_page_open_tab')}: ${new URL(href).hostname}`;
  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onClick}
        className="text-link-prose font-medium underline"
      >
        {children}
      </a>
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
    </>
  );
}

/**
 * Fork (snotra): the markdown anchor of a reply. A link to a page on the canvas-drop page host
 * becomes the link above; every other link stays the upstream anchor.
 */
export const CanvasPageAnchor: React.ElementType = memo(function CanvasPageAnchor({
  href,
  children,
}: AnchorProps) {
  const baseHost = useCanvasDropPageBaseHost();
  if (readPageUrl(href, baseHost) == null) {
    return <PlainAnchor href={href}>{children}</PlainAnchor>;
  }
  return <CanvasPageHostLink href={href}>{children}</CanvasPageHostLink>;
});
CanvasPageAnchor.displayName = 'CanvasPageAnchor';
