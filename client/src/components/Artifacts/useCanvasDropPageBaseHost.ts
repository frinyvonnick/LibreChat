import { CANVAS_DROP_PAGE_BASE_HOST, readPageBaseHost } from './canvasDropTools';
import { useGetStartupConfig } from '~/data-provider';

/**
 * Fork (snotra): the host canvas-drop pages live under, from the startup config (host of the
 * canvas-drop MCP server), checked; the default host when the config names none.
 */
export default function useCanvasDropPageBaseHost(): string {
  const { data: startupConfig } = useGetStartupConfig();
  return readPageBaseHost(startupConfig?.canvasDropPageBaseHost) ?? CANVAS_DROP_PAGE_BASE_HOST;
}
