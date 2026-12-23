/**
 * Fork (snotra): the canvas-drop page host. Pages live on `<slug>.<base host>`, the host of the
 * canvas-drop MCP server: the startup config serves it, and this one stands in when it does not.
 * A reply link to such a page reopens the canvas-drop MCP App that shows it (`CanvasPageLink`).
 */
export const CANVAS_DROP_PAGE_BASE_HOST = 'yvonnickfrin.page';

const PAGE_LABEL_PATTERN = /^[a-z0-9-]{1,63}$/;
/** Two labels at least: a bare `page` or `localhost` would put every site under it. */
const BASE_HOST_PATTERN = /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;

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

/** The public page address: a page host of canvas-drop only. */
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
