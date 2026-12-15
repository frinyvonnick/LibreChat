import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { ArtifactRowKind } from '~/utils/artifacts';
import type { Artifact } from '~/common';
import {
  readCanvasPage,
  readPageUrl,
  canvasPageArtifactId,
  CANVAS_PAGE_ARTIFACT_TYPE,
} from './canvasDropTools';
import ArtifactRow from '~/components/Chat/Messages/Content/Parts/ArtifactRow';
import { useMessagePartsHost } from '~/Providers/MessagePartsHostContext';
import useCanvasDropPageBaseHost from './useCanvasDropPageBaseHost';
import { useLocalize } from '~/hooks';

const CANVAS_PAGE_ROW_KIND: ArtifactRowKind = {
  lang: '',
  label: { text: 'canvas-drop' },
  rendersPreview: true,
  fallbackGlyph: 'preview',
};

interface CanvasPageCardProps {
  name: string | null | undefined;
  args: unknown;
  output?: string | null;
  failed?: boolean;
}

/** The page address of the panel's entry for the page, if it has one. */
function readRegisteredUrl(registered: Artifact | undefined, baseHost: string): string | null {
  try {
    return readPageUrl(JSON.parse(registered?.content ?? '')?.url, baseHost);
  } catch {
    return null;
  }
}

/** The page slug, read from its public address, names the row; the generic label otherwise. */
function pageTitle(url: string | null): string | null {
  if (url == null) {
    return null;
  }
  return new URL(url).hostname.split('.')[0] || null;
}

/**
 * Fork (snotra) L2: the card under a canvas-drop tool call that shows the page in the side
 * panel. It follows `ToolArtifactCard`: one registration per page (the latest card claims
 * it), the panel opens on its own only for a card mounted during the reply and only for the
 * tools of `CANVAS_DROP_AUTO_OPEN_TOOLS`; in history it waits for a click. The artifact holds
 * `{ canvasId, url }` only: the frame asks for its single-use link at every opening.
 */
function CanvasPageCardView({
  page,
}: {
  page: { canvasId: string; url: string | null; autoOpen: boolean };
}) {
  const localize = useLocalize();
  const claimKey = useId();
  const artifactId = canvasPageArtifactId(page.canvasId);
  const { useMessage, useArtifactPanel, useToolArtifactClaim } = useMessagePartsHost();
  const { isSubmitting, messageId } = useMessage();
  const { currentArtifactId, registered, register, open, close } = useArtifactPanel(artifactId);
  const [claim, setClaim] = useToolArtifactClaim(artifactId);
  const mountedDuringReply = useRef(isSubmitting === true);
  const isMyClaim = claim === claimKey;
  const isSelected = currentArtifactId === artifactId;
  const baseHost = useCanvasDropPageBaseHost();
  /* Fork (snotra): a later call about the page may name no address (update_canvas): the card
   * keeps the last one known, from the panel or from an earlier render, so links to the page
   * keep finding it. */
  const lastUrl = useRef<string | null>(page.url);
  const url = page.url ?? readRegisteredUrl(registered, baseHost) ?? lastUrl.current;
  lastUrl.current = url;
  const title = pageTitle(url) ?? localize('com_ui_canvas_page');

  const artifact = useMemo<Artifact>(
    () => ({
      id: artifactId,
      type: CANVAS_PAGE_ARTIFACT_TYPE,
      title,
      content: JSON.stringify({ canvasId: page.canvasId, url }),
      messageId: messageId || undefined,
      lastUpdateTime: Date.now(),
    }),
    [artifactId, title, page.canvasId, url, messageId],
  );

  useLayoutEffect(() => {
    setClaim(claimKey);
    return () => {
      setClaim((previous) => (previous === claimKey ? null : previous));
    };
  }, [claimKey, setClaim]);

  useEffect(() => {
    if (!isMyClaim) {
      return;
    }
    if (
      registered != null &&
      registered.content === artifact.content &&
      registered.type === artifact.type &&
      registered.title === artifact.title
    ) {
      return;
    }
    register(artifact);
  }, [artifact, registered, isMyClaim, register]);

  /* Fork (snotra): a card that lost the claim to a later call naming no address hands its own
   * address to the page entry, which the claiming card then keeps. */
  useEffect(() => {
    if (isMyClaim || page.url == null || registered == null) {
      return;
    }
    if (readRegisteredUrl(registered, baseHost) != null) {
      return;
    }
    register({
      ...registered,
      title: pageTitle(page.url) ?? registered.title,
      content: JSON.stringify({ canvasId: page.canvasId, url: page.url }),
    });
  }, [isMyClaim, page.url, page.canvasId, registered, baseHost, register]);

  useEffect(() => {
    if (page.autoOpen && mountedDuringReply.current) {
      open(artifactId);
    }
  }, [artifactId, page.autoOpen, open]);

  if (claim != null && !isMyClaim) {
    return null;
  }

  return (
    <ArtifactRow
      title={title}
      kind={CANVAS_PAGE_ROW_KIND}
      isSelected={isSelected}
      onOpen={() => (isSelected ? close() : open(artifactId))}
      artifactId={artifactId}
    />
  );
}

const CanvasPageCard = memo(({ name, args, output, failed }: CanvasPageCardProps) => {
  const baseHost = useCanvasDropPageBaseHost();
  const page = readCanvasPage({ name, args, output, failed, baseHost });
  if (page == null) {
    return null;
  }
  return <CanvasPageCardView key={page.canvasId} page={page} />;
});

CanvasPageCard.displayName = 'CanvasPageCard';

export default CanvasPageCard;
