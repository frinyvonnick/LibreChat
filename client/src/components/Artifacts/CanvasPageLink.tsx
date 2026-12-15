import React, { memo, useMemo } from 'react';
import { useRecoilValue } from 'recoil';
import { ExternalLink } from 'lucide-react';
import { a as PlainAnchor } from '~/components/Chat/Messages/Content/MarkdownComponents';
import { useMessagePartsHost } from '~/Providers/MessagePartsHostContext';
import { findCanvasPageArtifactId, readPageUrl } from './canvasDropTools';
import useCanvasDropPageBaseHost from './useCanvasDropPageBaseHost';
import { useLocalize } from '~/hooks';
import store from '~/store';

type AnchorProps = { href: string; children: React.ReactNode };

/**
 * Fork (snotra): the link of a reply to a canvas-drop page, as a button that opens the page in
 * the side panel like its page card, followed by a link that opens it in a tab.
 */
function CanvasPageLinkButton({
  artifactId,
  href,
  children,
}: AnchorProps & { artifactId: string }) {
  const localize = useLocalize();
  const { useArtifactPanel } = useMessagePartsHost();
  const { open } = useArtifactPanel(artifactId);
  const openTabLabel = localize('com_ui_canvas_page_open_tab');
  return (
    <>
      <button
        type="button"
        onClick={() => open(artifactId)}
        className="inline cursor-pointer bg-transparent p-0 text-start font-medium underline underline-offset-2"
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
    </>
  );
}

/** Only links on the page host subscribe to the artifact store. */
function CanvasPageHostLink({ href, children, baseHost }: AnchorProps & { baseHost: string }) {
  const artifacts = useRecoilValue(store.artifactsState);
  const artifactId = useMemo(
    () => findCanvasPageArtifactId(href, artifacts, baseHost),
    [href, artifacts, baseHost],
  );
  if (artifactId == null) {
    return <PlainAnchor href={href}>{children}</PlainAnchor>;
  }
  return (
    <CanvasPageLinkButton artifactId={artifactId} href={href}>
      {children}
    </CanvasPageLinkButton>
  );
}

/**
 * Fork (snotra): the markdown anchor of a reply. A link to a page a card of the conversation
 * registered becomes a button to the panel; every other link stays the upstream anchor.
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
