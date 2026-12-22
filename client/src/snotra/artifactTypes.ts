import { MCP_APP_ARTIFACT_TYPE } from '~/components/MCPUIResource/mcpAppArtifact';

/**
 * Fork (snotra): the artifact types the fork adds to the side panel that have no source view,
 * so the panel offers their preview only. `utils/artifacts` reads this set by one line; each
 * feature adds its type here. Kept apart from the views, which `utils/artifacts` must not import.
 */
export const SNOTRA_PREVIEW_ONLY_ARTIFACT_TYPES: ReadonlySet<string> = new Set([
  MCP_APP_ARTIFACT_TYPE,
]);

/**
 * Types the panel never offers to undock into a window: an MCP App talks to its host through the
 * App Bridge, which listens on the main window only. An undocked panel keeps its dock action.
 */
const DOCKED_ONLY_ARTIFACT_TYPES: ReadonlySet<string> = new Set([MCP_APP_ARTIFACT_TYPE]);

export function snotraAllowsUndock(type: string | null | undefined): boolean {
  return type == null || !DOCKED_ONLY_ARTIFACT_TYPES.has(type);
}
