import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Spinner } from '@librechat/client';
import { ExternalLink, RotateCw } from 'lucide-react';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useReinitializeMCPServerMutation } from 'librechat-data-provider/react-query';
import type { TranslationKeys } from '~/hooks';
import type { Artifact } from '~/common';
import {
  CANVAS_DROP_SERVER_NAME,
  canvasPageArtifactId,
  isCanvasEmbedUrl,
  readCanvasId,
  readPageUrl,
  readPageBaseHost,
} from './canvasDropTools';
import useCanvasDropPageBaseHost from './useCanvasDropPageBaseHost';
import { useLocalize } from '~/hooks';

/**
 * Fork (snotra) L2: the side-panel view of a canvas-drop page.
 *
 * Every mount and every « Recharger » asks `POST /api/canvas-drop/embed-link` for a fresh
 * single-use link: a link serves once, and none is stored. The answer is checked again here
 * before it reaches the frame, against the host the server checked it against (`pageBaseHost`). The frame cannot navigate the top window, and sends no referrer.
 */

const FRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups';

const ERROR_MESSAGES: Record<string, TranslationKeys> = {
  MCP_REAUTH_REQUIRED: 'com_ui_canvas_page_reauth',
  CANVAS_NOT_FOUND: 'com_ui_canvas_page_not_found',
  CANVAS_NOT_PUBLISHED: 'com_ui_canvas_page_not_published',
};
const FALLBACK_MESSAGE: TranslationKeys = 'com_ui_canvas_page_unavailable';

type FrameState =
  | { status: 'loading' }
  | { status: 'ready'; embedUrl: string }
  | { status: 'error'; code: string };

type EmbedLink = { embedUrl?: unknown; expiresAt?: unknown; pageBaseHost?: unknown };

/**
 * The page of an artifact a page card registered. A message can declare an artifact of this
 * type in its text, so the id must be the card's, and the content is checked again.
 */
function readPage(
  artifact: Artifact,
  baseHost: string,
): { canvasId: string; url: string | null } | null {
  try {
    const page = JSON.parse(artifact.content ?? '') as { canvasId?: unknown; url?: unknown };
    const canvasId = readCanvasId(page.canvasId);
    if (canvasId == null || artifact.id !== canvasPageArtifactId(canvasId)) {
      return null;
    }
    return { canvasId, url: readPageUrl(page.url, baseHost) };
  } catch {
    return null;
  }
}

function readErrorCode(error: unknown): string {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response?.data?.code;
  return typeof code === 'string' ? code : 'UPSTREAM_ERROR';
}

export default function CanvasPageFrame({ artifact }: { artifact: Artifact }) {
  const localize = useLocalize();
  const baseHost = useCanvasDropPageBaseHost();
  const page = useMemo(() => readPage(artifact, baseHost), [artifact, baseHost]);
  const [state, setState] = useState<FrameState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { mutateAsync: reinitialize } = useReinitializeMCPServerMutation();
  const canvasId = page?.canvasId;

  useEffect(() => {
    if (canvasId == null) {
      return;
    }
    let current = true;
    setState({ status: 'loading' });
    request
      .post(`${apiBaseUrl()}/api/canvas-drop/embed-link`, { canvasId })
      .then((link: EmbedLink) => {
        if (!current) {
          return;
        }
        const embedUrl = typeof link?.embedUrl === 'string' ? link.embedUrl : '';
        const pageBaseHost = readPageBaseHost(link?.pageBaseHost);
        setState(
          pageBaseHost != null && isCanvasEmbedUrl(embedUrl, pageBaseHost)
            ? { status: 'ready', embedUrl }
            : { status: 'error', code: 'UPSTREAM_ERROR' },
        );
      })
      .catch((error: unknown) => {
        if (current) {
          setState({ status: 'error', code: readErrorCode(error) });
        }
      });
    return () => {
      current = false;
    };
  }, [canvasId, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  const reconnect = useCallback(async () => {
    const response = await reinitialize(CANVAS_DROP_SERVER_NAME);
    if (response?.oauthUrl) {
      window.open(response.oauthUrl, '_blank', 'noopener,noreferrer');
    }
  }, [reinitialize]);

  if (page == null) {
    return (
      <div className="text-text-secondary flex h-full w-full items-center justify-center p-4 text-sm">
        {localize(FALLBACK_MESSAGE)}
      </div>
    );
  }

  const tabUrl =
    page.url ?? (state.status === 'ready' ? `${new URL(state.embedUrl).origin}/` : null);
  const title = artifact.title || localize('com_ui_canvas_page');

  return (
    <div className="bg-surface-primary flex h-full w-full flex-col">
      <div className="border-border-light flex items-center justify-end gap-2 border-b px-2 py-1">
        <Button size="sm" variant="ghost" onClick={reload}>
          <RotateCw className="size-4" aria-hidden="true" />
          <span>{localize('com_ui_canvas_page_reload')}</span>
        </Button>
        {tabUrl != null && (
          <a
            href={tabUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-text-primary hover:bg-surface-hover inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            <span>{localize('com_ui_canvas_page_open_tab')}</span>
          </a>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {state.status === 'loading' && (
          <div className="flex h-full w-full items-center justify-center" role="status">
            <Spinner className="size-5" aria-hidden="true" />
            <span className="sr-only">{localize('com_ui_canvas_page_loading')}</span>
          </div>
        )}
        {state.status === 'ready' && (
          <iframe
            key={state.embedUrl}
            title={title}
            src={state.embedUrl}
            sandbox={FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            allow=""
            className="h-full w-full border-0"
          />
        )}
        {state.status === 'error' && (
          <div className="text-text-secondary flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center text-sm">
            <p>{localize(ERROR_MESSAGES[state.code] ?? FALLBACK_MESSAGE)}</p>
            {state.code === 'MCP_REAUTH_REQUIRED' && (
              <Button size="sm" variant="outline" onClick={reconnect}>
                {localize('com_ui_canvas_page_reconnect')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
