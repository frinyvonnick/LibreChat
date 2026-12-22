import type { Artifact } from '~/common';
import { MCP_APP_ARTIFACT_TYPE } from '~/components/MCPUIResource/mcpAppArtifact';
import MCPAppPanelFrame from '~/components/MCPUIResource/MCPAppPanelFrame';

/**
 * Fork (snotra): the panel view of an artifact type the fork adds, or `null` for any other type,
 * which `ArtifactTabs` then draws as upstream does. Each feature adds its type here.
 */
export function snotraArtifactView(artifact: Artifact): JSX.Element | null {
  if (artifact.type === MCP_APP_ARTIFACT_TYPE) {
    return <MCPAppPanelFrame artifact={artifact} />;
  }
  return null;
}
