import type { UIResource } from 'librechat-data-provider';

/**
 * Fork (snotra): who the page an App shows belongs to, as its tool result says it
 * (`structuredContent.pageAccess`, written by canvas-drop). Decision of 23/12: a page of the
 * person's own, or one shared with them by someone, opens in the pane on its own; a public or
 * unknown page draws no App, and the link card of the reply stays the way in.
 */
const OPENS_ON_ITS_OWN = new Set(['owner', 'shared']);

function readPageAccess(app: UIResource): unknown {
  const content = app.structuredContent as { pageAccess?: unknown } | null | undefined;
  return content?.pageAccess;
}

/** A page of the person's own or shared with them: the only App that opens on its own. */
export function opensOnItsOwn(app: UIResource): boolean {
  const access = readPageAccess(app);
  return typeof access === 'string' && OPENS_ON_ITS_OWN.has(access);
}

/** An App that says it shows a page and that the page is not the person's: any other value,
 *  `public` and `unknown` among them, keeps it out of the thread. Without the key, an App is
 *  drawn as upstream draws it. */
export function showsAPageOfSomeoneElse(app: UIResource): boolean {
  return readPageAccess(app) !== undefined && !opensOnItsOwn(app);
}
