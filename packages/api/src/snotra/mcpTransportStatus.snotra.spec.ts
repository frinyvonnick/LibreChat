/**
 * Fork (snotra): the MCP transport's expected noise leaves an outgoing span's status unset.
 * Real `fetch` (undici) against a local server, under the real undici instrumentation: a GET that
 * the server answers 405 (allowed by MCP Streamable HTTP) and a stream the caller aborts are not
 * errors; a reset connection, a 500, a timeout and a 405 outside MCP still are.
 */
import http from 'node:http';
import { once } from 'node:events';
import { tracing } from '@opentelemetry/sdk-node';
import { SpanStatusCode } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { AddressInfo } from 'node:net';
import { withMcpTransportStatus } from './mcpTransportStatus';

const EVENT_STREAM = { accept: 'text/event-stream' };
const MCP_POST = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
  'mcp-protocol-version': '2025-06-18',
};
const TIMEOUT_MS = 50;

describe('MCP transport noise is not an error (fork snotra)', () => {
  let server: http.Server;
  let base: string;
  let exporter: tracing.InMemorySpanExporter;
  let undici: UndiciInstrumentation;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      if (request.url === '/reset') {
        request.socket.destroy();
        return;
      }
      if (request.url === '/fail') {
        response.writeHead(500).end();
        return;
      }
      if (request.url === '/slow') return;
      if (request.url === '/missing') {
        response.writeHead(404).end();
        return;
      }
      if (request.url === '/denied') {
        response.writeHead(401).end();
        return;
      }
      if (request.method === 'GET' && request.url === '/mcp') {
        response.writeHead(405, { allow: 'POST' }).end();
        return;
      }
      if (request.method === 'GET' && request.url === '/stream') {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(': ouvert\n\n');
        return;
      }
      response.writeHead(405).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    exporter = new tracing.InMemorySpanExporter();
    undici = new UndiciInstrumentation({
      startSpanHook: () => ({ 'snotra.test.upstream_hook': true }),
    });
    const config = withMcpTransportStatus({
      instrumentations: [undici],
      spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
    });
    const provider = new tracing.BasicTracerProvider({ spanProcessors: config.spanProcessors });
    undici.setTracerProvider(provider);
    undici.enable();
  });

  afterAll(async () => {
    undici.disable();
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });

  beforeEach(() => exporter.reset());

  const onlySpan = () => {
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    return spans[0];
  };

  it('leaves unset a GET that an MCP server answers 405, and keeps the upstream hook', async () => {
    const response = await fetch(`${base}/mcp`, { headers: EVENT_STREAM });
    expect(response.status).toBe(405);
    const span = onlySpan();
    expect(span.attributes['http.response.status_code']).toBe(405);
    expect(span.attributes['snotra.test.upstream_hook']).toBe(true);
    expect(span.attributes['snotra.http.event_stream_or_mcp']).toBe(true);
    expect(span.status.code).toBe(SpanStatusCode.UNSET);
  });

  it('leaves unset, without an exception event, an MCP stream the caller aborts', async () => {
    const controller = new AbortController();
    const response = await fetch(`${base}/stream`, {
      headers: EVENT_STREAM,
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    await expect(reader.read()).rejects.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    const span = onlySpan();
    expect(span.status.code).toBe(SpanStatusCode.UNSET);
    expect(span.events.filter((event) => event.name === 'exception')).toHaveLength(0);
  });

  it('keeps ERROR on a 405 outside MCP', async () => {
    await fetch(`${base}/mcp`);
    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
  });

  it('keeps ERROR on an MCP connection reset, a 500 and a timeout', async () => {
    await expect(
      fetch(`${base}/reset`, { method: 'POST', headers: MCP_POST, body: '{}' }),
    ).rejects.toThrow();
    await fetch(`${base}/fail`, { method: 'POST', headers: MCP_POST, body: '{}' });
    await expect(
      fetch(`${base}/slow`, { headers: EVENT_STREAM, signal: AbortSignal.timeout(TIMEOUT_MS) }),
    ).rejects.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(3);
    for (const span of spans) expect(span.status.code).toBe(SpanStatusCode.ERROR);
  });

  it('keeps ERROR on an abort outside MCP and an event stream', async () => {
    const controller = new AbortController();
    const response = await fetch(`${base}/stream`, { signal: controller.signal });
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    await expect(reader.read()).rejects.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
  });

  it('keeps ERROR on a 405 to an MCP POST, and on a 404 or a 401 to an MCP GET', async () => {
    await fetch(`${base}/mcp`, { method: 'POST', headers: MCP_POST, body: '{}' });
    await fetch(`${base}/missing`, { headers: EVENT_STREAM });
    await fetch(`${base}/denied`, { headers: EVENT_STREAM });
    const spans = exporter.getFinishedSpans();
    expect(spans.map((span) => span.attributes['http.response.status_code'])).toEqual([
      405, 404, 401,
    ]);
    for (const span of spans) expect(span.status.code).toBe(SpanStatusCode.ERROR);
  });

  it('wraps the upstream hook once, even when the SDK is built twice in a process', () => {
    let upstreamCalls = 0;
    const instrumentation = new UndiciInstrumentation({
      enabled: false,
      startSpanHook: () => {
        upstreamCalls += 1;
        return {};
      },
    });
    const config = {
      instrumentations: [instrumentation],
      spanProcessors: [new tracing.SimpleSpanProcessor(new tracing.InMemorySpanExporter())],
    };
    withMcpTransportStatus(config);
    withMcpTransportStatus(config);
    const hook = instrumentation.getConfig().startSpanHook!;
    const attributes = hook({ headers: ['accept', 'text/event-stream'] } as never);
    expect(upstreamCalls).toBe(1);
    expect(attributes).toEqual({ 'snotra.http.event_stream_or_mcp': true });
  });

  it('leaves a configuration that exports no span as it is', () => {
    const silent = { instrumentations: [], spanProcessors: [] };
    expect(withMcpTransportStatus(silent)).toBe(silent);
    const unset = { instrumentations: [] };
    expect(withMcpTransportStatus(unset)).toBe(unset);
  });
});
