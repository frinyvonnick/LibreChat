/**
 * Fork (snotra): the MCP transport's expected noise is not an error on its outgoing spans.
 *
 * The undici instrumentation marks ERROR on any 4xx and on any failed request. It does not know
 * MCP Streamable HTTP, where a server may answer 405 to the GET that would open a server-sent
 * event stream, and where the client aborts its open stream at the end of a turn. Per the OTel
 * conventions, an intentional cancellation leaves the status unset; the 405 is an answer the
 * protocol allows. These spans made most of LibreChat's errors in the sink (30/12: 136 traces of
 * aborted streams, about 120 of 405s in 24 hours), hiding the real failures.
 *
 * A request is MCP when its headers say so (`mcp-protocol-version`, `mcp-session-id`, or an
 * `accept` that names `text/event-stream`). On such a span, and only for these two cases, the
 * ERROR status (and the exception of an abort) is not recorded. A reset connection, a timeout
 * (`TimeoutError`), a 5xx or any other 4xx stays an error.
 */
import { SpanStatusCode } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { Context, Exception, SpanStatus, TimeInput } from '@opentelemetry/api';
import type { NodeSDKConfiguration } from '@opentelemetry/sdk-node';
import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace-base';

export const MCP_TRANSPORT_ATTRIBUTE = 'snotra.mcp.transport';

const MCP_HEADERS = ['mcp-protocol-version', 'mcp-session-id'];
const EVENT_STREAM = 'text/event-stream';
const METHOD_NOT_ALLOWED = 405;

type UndiciRequest = { headers?: unknown };

/** Request header names and values, from undici's array (v6+) or raw string (v5) form. */
function readHeaders(headers: unknown): Map<string, string> {
  const result = new Map<string, string>();
  if (Array.isArray(headers)) {
    for (let index = 0; index + 1 < headers.length; index += 2) {
      const name: unknown = headers[index];
      const value: unknown = headers[index + 1];
      if (typeof name === 'string') result.set(name.toLowerCase(), String(value));
    }
  } else if (typeof headers === 'string') {
    for (const line of headers.split('\r\n')) {
      const colon = line.indexOf(':');
      if (colon > 0)
        result.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  return result;
}

export function isMcpTransportRequest(request: UndiciRequest): boolean {
  const headers = readHeaders(request.headers);
  if (MCP_HEADERS.some((name) => headers.has(name))) return true;
  return (headers.get('accept') ?? '').toLowerCase().includes(EVENT_STREAM);
}

function isIntentionalAbort(exception: unknown): boolean {
  return (
    typeof exception === 'object' &&
    exception !== null &&
    (exception as { name?: unknown }).name === 'AbortError'
  );
}

function isAllowedMethodNotAllowed(span: Span): boolean {
  return (
    span.attributes['http.request.method'] === 'GET' &&
    span.attributes['http.response.status_code'] === METHOD_NOT_ALLOWED
  );
}

/** Filters, on MCP transport spans only, the ERROR of an intentional abort or an allowed 405. */
class McpTransportStatusProcessor implements SpanProcessor {
  onStart(span: Span, _parentContext: Context): void {
    if (span.attributes[MCP_TRANSPORT_ATTRIBUTE] !== true) return;
    const recordException = span.recordException.bind(span);
    const setStatus = span.setStatus.bind(span);
    let aborted = false;
    span.recordException = (exception: Exception, time?: TimeInput): void => {
      if (isIntentionalAbort(exception)) {
        aborted = true;
        return;
      }
      recordException(exception, time);
    };
    span.setStatus = (status: SpanStatus): Span => {
      if (status.code === SpanStatusCode.ERROR && (aborted || isAllowedMethodNotAllowed(span))) {
        return span;
      }
      return setStatus(status);
    };
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

function markMcpTransport(instrumentation: UndiciInstrumentation): void {
  const current = instrumentation.getConfig();
  const upstreamHook = current.startSpanHook;
  instrumentation.setConfig({
    ...current,
    startSpanHook: (request) => {
      const attributes = upstreamHook?.(request) ?? {};
      return isMcpTransportRequest(request)
        ? { ...attributes, [MCP_TRANSPORT_ATTRIBUTE]: true }
        : attributes;
    },
  });
}

/**
 * Adds the filter when spans are exported (a non-empty processor list, as `withTurnCorrelation`
 * builds it); with none, or the empty list of disabled traces, the configuration stays as is.
 */
export function withMcpTransportStatus(
  config: Partial<NodeSDKConfiguration>,
): Partial<NodeSDKConfiguration> {
  if (!config.spanProcessors?.length) return config;
  for (const instrumentation of config.instrumentations?.flat() ?? []) {
    if (instrumentation instanceof UndiciInstrumentation) markMcpTransport(instrumentation);
  }
  return {
    ...config,
    spanProcessors: [new McpTransportStatusProcessor(), ...config.spanProcessors],
  };
}
