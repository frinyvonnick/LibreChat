import express from 'express';
import request from 'supertest';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { logger } from '@librechat/data-schemas';
import { FileSources } from 'librechat-data-provider';
import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '@librechat/data-schemas';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  buildTenantContext,
  requestContextMiddleware,
  runWithTenantContext,
} from '~/middleware/tenant';
import { agentStartupIngressMiddleware, agentStartupTelemetryMiddleware } from '~/agents/startup';
import { initializeTelemetry, resetTelemetryForTests, shutdownTelemetry } from '~/telemetry/sdk';
import { protectChatTelemetry } from '~/protection/telemetry';
import { runWithConversation } from './turnCorrelation';

const ENV = {
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
  OTEL_NODE_RESOURCE_DETECTORS: 'none',
  OTEL_METRICS_EXPORTER: 'none',
};

/** What the pilot panel sends on every request of a turn. */
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const TRACEPARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;
const CORRELATION_ID = '0d8e3c51-7a2b-4c39-9f0e-2a6b1c4d5e6f';
/** The conversation id LibreChat creates for a new conversation, unknown to the client. */
const CONVERSATION_ID = '9a7b6c5d-4e3f-4a1b-8c2d-1e0f9a8b7c6d';
/** A second turn whose baggage carries a value no identifier looks like. */
const FORGED_TRACE_ID = '5cf92f3577b34da6a3ce929d0e0e4737';
const FORGED_CORRELATION_ID = 'Bearer%20secret-token';

interface Attribute {
  key: string;
  value: { stringValue?: string; intValue?: number; boolValue?: boolean };
}

interface WireSpan {
  name: string;
  traceId: string;
  attributes: Attribute[];
}

interface WireLog {
  traceId?: string;
  body: { stringValue?: string };
  attributes: Attribute[];
}

interface Payload {
  resourceSpans?: { scopeSpans: { spans: WireSpan[] }[] }[];
  resourceLogs?: { scopeLogs: { logRecords: WireLog[] }[] }[];
}

type ChatRequest = Request & { config?: AppConfig; user?: { id?: string; tenantId?: string } };

const ordinary: AppConfig = { config: {}, fileStrategy: FileSources.local, imageOutputType: 'png' };

function value(item: WireSpan | WireLog, key: string) {
  const found = item.attributes.find((attribute) => attribute.key === key)?.value;
  return found?.stringValue ?? found?.intValue ?? found?.boolValue;
}

function readBaggage(headers: IncomingHttpHeaders): Record<string, string> {
  const raw = headers.baggage;
  const entries: Record<string, string> = {};
  for (const member of (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',')) {
    const [key, entry] = member.split(';', 1)[0].split('=');
    if (key?.trim()) entries[key.trim()] = decodeURIComponent(entry?.trim() ?? '');
  }
  return entries;
}

function modelCall(headers: IncomingHttpHeaders[], traceId: string): IncomingHttpHeaders {
  const found = headers.find((item) => String(item.traceparent).split('-')[1] === traceId);
  if (!found) throw new Error(`no model call in trace ${traceId}`);
  return found;
}

/**
 * Real SDK, middleware, undici instrumentation and winston bridge. The turn answers its POST,
 * then calls the model and logs, the way the detached generation of a chat turn does.
 */
describe('turn correlation', () => {
  const spans: WireSpan[] = [];
  const logs: WireLog[] = [];
  const modelHeaders: IncomingHttpHeaders[] = [];
  const turns: Promise<void>[] = [];
  const previous: NodeJS.ProcessEnv = {};

  const collector = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload: Payload = JSON.parse(body);
      for (const resource of payload.resourceSpans ?? []) {
        spans.push(...resource.scopeSpans.flatMap((scope) => scope.spans));
      }
      for (const resource of payload.resourceLogs ?? []) {
        logs.push(...resource.scopeLogs.flatMap((scope) => scope.logRecords));
      }
      res.setHeader('Content-Type', 'application/json');
      res.end('{}');
    });
  });

  const model = createServer((req, res) => {
    modelHeaders.push(req.headers);
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"choices":[]}');
    });
  });

  beforeAll(async () => {
    collector.listen(0, '127.0.0.1');
    model.listen(0, '127.0.0.1');
    await Promise.all([once(collector, 'listening'), once(model, 'listening')]);
    const collectorPort = (collector.address() as AddressInfo).port;
    const modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1/chat/completions`;
    const env = { ...ENV, OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}` };
    for (const [key, next] of Object.entries(env)) {
      previous[key] = process.env[key];
      process.env[key] = next;
    }
    initializeTelemetry({ OTEL_LOGS_ENABLED: 'true', OTEL_TRACING_ENABLED: 'true' });

    const generate = async () => {
      const response = await fetch(modelUrl, { method: 'POST', body: '{}' });
      await response.text();
      logger.info('[turn-correlation] model answered');
    };

    const app = express();
    app.use(requestContextMiddleware);
    app.use('/api/agents/chat', agentStartupIngressMiddleware);
    /** What `tenantContextMiddleware` does once authentication has set the user. */
    app.use((req: ChatRequest, _res: Response, next: NextFunction) => {
      req.user = { id: 'owner', tenantId: 'tenant' };
      runWithTenantContext(buildTenantContext(req), next);
    });
    app.post(
      '/api/agents/chat/:endpoint',
      protectChatTelemetry((req: ChatRequest, _res, next) => {
        req.config = ordinary;
        next();
      }, agentStartupTelemetryMiddleware),
      (req, res) => {
        const answered = once(res, 'close');
        runWithConversation(req, CONVERSATION_ID, () => {
          turns.push(answered.then(generate));
        });
        res.sendStatus(200);
      },
    );
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      await request(server)
        .post('/api/agents/chat/agents')
        .set('traceparent', TRACEPARENT)
        .set('baggage', `correlationId=${CORRELATION_ID},injected=client-entry`)
        .set('x-request-id', CORRELATION_ID)
        .expect(200);
      await request(server)
        .post('/api/agents/chat/agents')
        .set('traceparent', `00-${FORGED_TRACE_ID}-00f067aa0ba902b7-01`)
        .set('baggage', `correlationId=${FORGED_CORRELATION_ID}`)
        .expect(200);
      await Promise.all(turns);
      await shutdownTelemetry();
    } finally {
      server.close();
      model.closeAllConnections();
    }
  });

  afterAll(async () => {
    await resetTelemetryForTests();
    collector.close();
    model.close();
    for (const [key, next] of Object.entries(previous)) {
      if (next === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = next;
      }
    }
  });

  it('carries the client trace to the model call of the detached generation', () => {
    expect(modelHeaders).toHaveLength(2);
    expect(modelCall(modelHeaders, TRACE_ID)).toBeDefined();
  });

  it('sends the model only the correlation id and the conversation id LibreChat made', () => {
    expect(readBaggage(modelCall(modelHeaders, TRACE_ID))).toEqual({
      correlationId: CORRELATION_ID,
      conversationId: CONVERSATION_ID,
    });
  });

  it('keeps the request id on the log lines of the detached generation', () => {
    const [line] = logs.filter((log) => log.traceId === TRACE_ID && value(log, 'request_id'));
    expect(value(line, 'request_id')).toBe(CORRELATION_ID);
  });

  it('finds the whole turn by its correlation id and by its conversation id', () => {
    const turnSpans = spans.filter((span) => span.traceId === TRACE_ID);
    const generationLines = logs.filter(
      (log) => log.body.stringValue === '[turn-correlation] model answered',
    );
    const turnLines = generationLines.filter((log) => log.traceId === TRACE_ID);
    expect(turnLines).toHaveLength(1);

    const byCorrelation = spans.filter((span) => value(span, 'correlationId') === CORRELATION_ID);
    expect(byCorrelation).toEqual(turnSpans);
    expect(byCorrelation.map((span) => span.name)).toEqual(
      expect.arrayContaining(['POST', 'POST /api/agents/chat/:endpoint']),
    );
    expect(logs.filter((log) => value(log, 'correlationId') === CORRELATION_ID)).toEqual(turnLines);

    const byConversation = spans.filter(
      (span) => value(span, 'conversationId') === CONVERSATION_ID,
    );
    expect(byConversation.map((span) => span.name)).toEqual(
      expect.arrayContaining(['POST', 'POST /api/agents/chat/:endpoint']),
    );
    expect(generationLines.every((log) => value(log, 'conversationId') === CONVERSATION_ID)).toBe(
      true,
    );
  });

  it('copies no baggage value that is not an identifier', () => {
    const forged = [...spans, ...logs].filter(
      (item) => item.traceId === FORGED_TRACE_ID && value(item, 'correlationId') !== undefined,
    );
    expect(spans.some((span) => span.traceId === FORGED_TRACE_ID)).toBe(true);
    expect(forged).toEqual([]);
    expect(readBaggage(modelCall(modelHeaders, FORGED_TRACE_ID)).correlationId).toBeUndefined();
    expect(readBaggage(modelCall(modelHeaders, FORGED_TRACE_ID)).conversationId).toBe(
      CONVERSATION_ID,
    );
  });
});
