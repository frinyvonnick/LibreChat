import { Constants } from 'librechat-data-provider';

/**
 * Fork (snotra) L2: which canvas-drop tool calls show the page in the side panel.
 *
 * Provisional split (Q5, 14/12), kept to two named lists so it changes in one line: moving
 * `create_canvas` and `update_canvas` to the first list makes them open the panel too. No
 * other file names these tools.
 */

/**
 * Tools that change the live version, and `get_canvas`: a card, and the panel opens on its own
 * during the reply. Fork (snotra) P1: Snotra reads a page a sub-agent published with
 * `get_canvas`; that call is in the main thread, so the card stays after a reload.
 */
export const CANVAS_DROP_AUTO_OPEN_TOOLS = [
  'deploy_canvas',
  'finalize_deploy',
  'publish_changes',
  'publish_draft',
  'confirm_publication',
  'rollback_canvas',
  'get_canvas',
] as const;

/** Tools that draw a card to click, without opening the panel. */
export const CANVAS_DROP_CARD_ONLY_TOOLS = ['create_canvas', 'update_canvas'] as const;

export const CANVAS_DROP_SERVER_NAME = 'canvas-drop';
/**
 * Pages live on `<slug>.<base host>`; the frame and the tab link never leave it. The base host
 * is the host of the canvas-drop MCP server: the startup config and the embed route serve it,
 * and this one stands in when they do not.
 */
export const CANVAS_DROP_PAGE_BASE_HOST = 'yvonnickfrin.page';
export const CANVAS_PAGE_ARTIFACT_TYPE = 'application/vnd.snotra.canvas-page';

/** Tools whose answer, not their arguments, names the page: `get_canvas` may take `ref`. */
const ID_FROM_OUTPUT_TOOLS = new Set<string>(['create_canvas', 'get_canvas']);
const EMBED_ENTRY_PATH = '/.well-known/canvas-drop/embed';
const CANVAS_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const PAGE_LABEL_PATTERN = /^[a-z0-9-]{1,63}$/;
/** Two labels at least: a bare `page` or `localhost` would put every site under it. */
const BASE_HOST_PATTERN = /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;
const LINK_TOKEN_PATTERN = /^cdl1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const TOOL_SUFFIX = `${Constants.mcp_delimiter}${CANVAS_DROP_SERVER_NAME}`;
const autoOpenTools = new Set<string>(CANVAS_DROP_AUTO_OPEN_TOOLS);
const cardOnlyTools = new Set<string>(CANVAS_DROP_CARD_ONLY_TOOLS);

export type CanvasDropToolMatch = { tool: string; autoOpen: boolean };

/** `deploy_canvas_mcp_canvas-drop` → `{ tool: 'deploy_canvas', autoOpen: true }`. */
export function matchCanvasDropTool(name: string | null | undefined): CanvasDropToolMatch | null {
  if (name == null || !name.endsWith(TOOL_SUFFIX)) {
    return null;
  }
  const tool = name.slice(0, -TOOL_SUFFIX.length);
  if (autoOpenTools.has(tool)) {
    return { tool, autoOpen: true };
  }
  if (cardOnlyTools.has(tool)) {
    return { tool, autoOpen: false };
  }
  return null;
}

/** What the artifact stores: never a token, only the page and its public address. */
export type CanvasPage = { canvasId: string; url: string | null };

function readObject(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

export function readCanvasId(value: unknown): string | null {
  return typeof value === 'string' && CANVAS_ID_PATTERN.test(value) ? value : null;
}

/** A base host the server served, or `null` when it is not a plain host name. */
export function readPageBaseHost(value: unknown): string | null {
  return typeof value === 'string' && BASE_HOST_PATTERN.test(value) ? value : null;
}

/** `https://<one label>.<base host>`, without credentials or port. */
function isPageOrigin(url: URL, baseHost: string): boolean {
  const suffix = `.${baseHost}`;
  const { hostname } = url;
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    hostname.endsWith(suffix) &&
    PAGE_LABEL_PATTERN.test(hostname.slice(0, -suffix.length))
  );
}

/** The public page address, for « Ouvrir dans un onglet »: a page host of canvas-drop only. */
export function readPageUrl(
  value: unknown,
  baseHost: string = CANVAS_DROP_PAGE_BASE_HOST,
): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value);
    return isPageOrigin(url, baseHost) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The page a finished canvas-drop call is about, or `null` when no card should show: another
 * tool, a call still running or failed, an answer that is not the tool's JSON object.
 */
export function readCanvasPage({
  name,
  args,
  output,
  failed = false,
  baseHost = CANVAS_DROP_PAGE_BASE_HOST,
}: {
  name: string | null | undefined;
  args: unknown;
  output?: string | null;
  failed?: boolean;
  baseHost?: string;
}): (CanvasPage & { autoOpen: boolean }) | null {
  const match = matchCanvasDropTool(name);
  if (match == null || failed || !output) {
    return null;
  }
  const answer = readObject(output);
  if (answer == null) {
    return null;
  }
  const canvasId = ID_FROM_OUTPUT_TOOLS.has(match.tool)
    ? readCanvasId(answer.id)
    : readCanvasId(readObject(args)?.id);
  if (canvasId == null) {
    return null;
  }
  return { canvasId, url: readPageUrl(answer.url, baseHost), autoOpen: match.autoOpen };
}

export function canvasPageArtifactId(canvasId: string): string {
  return `canvas-page-${canvasId}`;
}

/**
 * Check of an entry address before it goes into the frame. The server already checked the
 * host against the canvas-drop MCP host, which it serves as `baseHost`; the client checks
 * again, and refuses anything that is not
 * `https://<slug>.<base host>/.well-known/canvas-drop/embed?t=cdl1.…`.
 */
export function isCanvasEmbedUrl(
  value: string,
  baseHost: string = CANVAS_DROP_PAGE_BASE_HOST,
): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const params = [...url.searchParams.keys()];
  return (
    isPageOrigin(url, baseHost) &&
    url.hash === '' &&
    url.pathname === EMBED_ENTRY_PATH &&
    params.length === 1 &&
    params[0] === 't' &&
    LINK_TOKEN_PATTERN.test(url.searchParams.get('t') ?? '')
  );
}

/** The artifact store as the panel keeps it, reduced to what a page lookup reads. */
type RegisteredArtifacts = Record<
  string,
  { id: string; type?: string; content?: string; lastUpdateTime?: number } | undefined
> | null;

/**
 * Fork (snotra): the panel artifact of the page a link in a reply points to, or `null` to keep
 * a plain link. The page is the one a page card of the conversation registered with the same
 * page host: the slug in the host is not the canvas id the embed route needs, so only a page
 * the conversation published or created can open in the panel. The path is not compared: the
 * panel always shows the page from its entry. Two pages that had the same host (a slug moved,
 * a page made again): the newest registration wins.
 */
export function findCanvasPageArtifactId(
  href: string,
  artifacts: RegisteredArtifacts,
  baseHost: string = CANVAS_DROP_PAGE_BASE_HOST,
): string | null {
  const linkUrl = readPageUrl(href, baseHost);
  if (linkUrl == null || artifacts == null) {
    return null;
  }
  const linkOrigin = new URL(linkUrl).origin;
  let found: { id: string; lastUpdateTime: number } | null = null;
  for (const artifact of Object.values(artifacts)) {
    if (artifact?.type !== CANVAS_PAGE_ARTIFACT_TYPE) {
      continue;
    }
    const page = readObject(artifact.content ?? '');
    const canvasId = readCanvasId(page?.canvasId);
    const pageUrl = readPageUrl(page?.url, baseHost);
    if (
      canvasId != null &&
      artifact.id === canvasPageArtifactId(canvasId) &&
      pageUrl != null &&
      new URL(pageUrl).origin === linkOrigin
    ) {
      const lastUpdateTime = artifact.lastUpdateTime ?? 0;
      if (found == null || lastUpdateTime >= found.lastUpdateTime) {
        found = { id: artifact.id, lastUpdateTime };
      }
    }
  }
  return found?.id ?? null;
}

/**
 * Fork (snotra): the page `POST /api/canvas-drop/resolve-page` named for a link, checked again:
 * a valid canvas id, and the address of the very page the link points to, on the page host.
 */
export function readResolvedCanvasPage(
  answer: unknown,
  href: string,
  baseHost: string = CANVAS_DROP_PAGE_BASE_HOST,
): CanvasPage | null {
  const page = readObject(answer);
  const canvasId = readCanvasId(page?.canvasId);
  const pageUrl = readPageUrl(page?.url, baseHost);
  const linkUrl = readPageUrl(href, baseHost);
  if (canvasId == null || pageUrl == null || linkUrl == null) {
    return null;
  }
  return new URL(pageUrl).origin === new URL(linkUrl).origin ? { canvasId, url: pageUrl } : null;
}

/** Fork (snotra): the `code` of a canvas-drop route refusal, `UPSTREAM_ERROR` otherwise. */
export function readCanvasDropErrorCode(error: unknown): string {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response?.data?.code;
  return typeof code === 'string' ? code : 'UPSTREAM_ERROR';
}
