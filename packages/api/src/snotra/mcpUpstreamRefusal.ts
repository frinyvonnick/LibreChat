import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';

/**
 * Fork (snotra): the refusals of an MCP server that an App proxy route answers as client errors.
 *
 * Upstream only treats its own `InvalidRequest` as a client error; any refusal from the MCP
 * server itself fell to a 500 and an error log. A server says "you asked for something I cannot
 * give" with `InvalidParams` (the TypeScript SDK's answer to an unknown resource, canvas-drop's
 * `NOT_PUBLISHED`) or with the code the MCP specification gives a missing resource on
 * `resources/read`. Both are the caller's request, not a host fault.
 */

/** The code the MCP specification gives a missing resource on `resources/read`. */
export const MCP_RESOURCE_NOT_FOUND = -32002;

const STATUS_BY_CODE: ReadonlyMap<number, number> = new Map([
  [ErrorCode.InvalidParams, 400],
  [MCP_RESOURCE_NOT_FOUND, 404],
]);

/** The HTTP status of an MCP server refusal, or `undefined` when the error is not one. */
export function upstreamRefusalStatus(error: unknown): number | undefined {
  if (error == null || typeof error !== 'object') {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'number' ? STATUS_BY_CODE.get(code) : undefined;
}
