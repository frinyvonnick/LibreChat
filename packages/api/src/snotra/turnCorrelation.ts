/**
 * fork (snotra) — the identifiers of a turn on every span and every log line.
 *
 * The pilot panel sends `baggage: correlationId=<uuid>` with each request of a turn, and LibreChat
 * makes the conversation id itself, even for the first message. Both become an attribute of every
 * span and a field of every winston line, so the log sink finds a turn by either value. Only these
 * two keys cross the process: the baggage of the detached generation, which undici forwards to the
 * model, is rebuilt from them, and any other entry a client sent stops here.
 */
import winston from 'winston';
import { logger, DETACHED_LOG } from '@librechat/data-schemas';
import { context, propagation, trace } from '@opentelemetry/api';
import { getSpanProcessorsFromEnv } from '@opentelemetry/sdk-node/build/src/utils';
import type { NodeSDKConfiguration, tracing } from '@opentelemetry/sdk-node';
import type { Context } from '@opentelemetry/api';
import type { IncomingMessage } from 'node:http';
import { getTelemetryRequestSpan } from '~/telemetry/requests';

const TURN_IDENTIFIER_KEYS = ['correlationId', 'conversationId'] as const;
type TurnIdentifierKey = (typeof TURN_IDENTIFIER_KEYS)[number];
type TurnIdentifiers = Partial<Record<TurnIdentifierKey, string>>;
const CORRELATION_ID_KEY: TurnIdentifierKey = 'correlationId';
const CONVERSATION_ID_KEY: TurnIdentifierKey = 'conversationId';
const MAX_IDENTIFIER_LENGTH = 128;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9_.:-]+$/;

/** A baggage value comes from the client: only an identifier-shaped value is kept. */
function toIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 &&
    trimmed.length <= MAX_IDENTIFIER_LENGTH &&
    IDENTIFIER_PATTERN.test(trimmed)
    ? trimmed
    : undefined;
}

function getTurnIdentifiers(scope: Context): TurnIdentifiers {
  const baggage = propagation.getBaggage(scope);
  const identifiers: TurnIdentifiers = {};
  for (const key of TURN_IDENTIFIER_KEYS) {
    const identifier = toIdentifier(baggage?.getEntry(key)?.value);
    if (identifier) identifiers[key] = identifier;
  }
  return identifiers;
}

class TurnCorrelationSpanProcessor implements tracing.SpanProcessor {
  onStart(span: tracing.Span, parentContext: Context): void {
    span.setAttributes(getTurnIdentifiers(parentContext));
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/** A field the line already names keeps its value. */
const turnCorrelationFormat = winston.format((info) => {
  if (Object.getOwnPropertyDescriptor(info, DETACHED_LOG)?.value === true) return info;
  for (const [key, identifier] of Object.entries(getTurnIdentifiers(context.active()))) {
    if (info[key] === undefined) info[key] = identifier;
  }
  return info;
});

let logFormatInstalled = false;

/** On the logger itself, so the console, the files and the OTLP transport all carry it. */
function installTurnCorrelationFormat(): void {
  if (logFormatInstalled) return;
  logger.format = winston.format.combine(turnCorrelationFormat(), logger.format);
  logFormatInstalled = true;
}

/**
 * Adds the turn identifiers to the SDK configuration. An explicit processor list turns off the
 * SDK's own resolution, so the exporting processors are resolved here the same way, from the
 * standard `OTEL_*` variables. A disabled signal keeps its empty list.
 */
export function withTurnCorrelation(
  config: Partial<NodeSDKConfiguration>,
): Partial<NodeSDKConfiguration> {
  installTurnCorrelationFormat();
  if (config.spanProcessors) return config;
  const exporting = getSpanProcessorsFromEnv();
  if (exporting.length === 0) return config;
  return { ...config, spanProcessors: [new TurnCorrelationSpanProcessor(), ...exporting] };
}

/**
 * Runs the rest of a turn with its conversation id: the request span gets it now, and every span,
 * log line and outgoing request started inside `run` carries it, with the client's correlation id.
 */
export function runWithConversation<T>(
  request: IncomingMessage,
  conversationId: unknown,
  run: () => T,
): T {
  const conversation = toIdentifier(conversationId);
  if (!conversation) return run();
  const active = context.active();
  const { correlationId } = getTurnIdentifiers(active);
  getTelemetryRequestSpan(request)?.setAttribute(CONVERSATION_ID_KEY, conversation);
  trace.getSpan(active)?.setAttribute(CONVERSATION_ID_KEY, conversation);
  const entries: Record<string, { value: string }> = {
    [CONVERSATION_ID_KEY]: { value: conversation },
  };
  if (correlationId) entries[CORRELATION_ID_KEY] = { value: correlationId };
  return context.with(propagation.setBaggage(active, propagation.createBaggage(entries)), run);
}
