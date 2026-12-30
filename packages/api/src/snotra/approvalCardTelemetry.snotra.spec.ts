/**
 * Fork (snotra) approval-card-telemetry: each answered card leaves one span in the sink, from
 * the moment it was shown to the moment the person answered, with the tool, where the card came
 * from, the decision, the delay and the person's Logto `sub`. An `ask_user_question` answer is
 * marked as a question, not a card. Neither the tool arguments nor the reason text leave the
 * process: the sink of 30/12 could not count the cards, nor tell a card from a question.
 */
import { trace } from '@opentelemetry/api';
import { tracing } from '@opentelemetry/sdk-node';
import type { Agents } from 'librechat-data-provider';
import { APPROVAL_CARD_SPAN, recordApprovalCardOutcome } from './approvalCardTelemetry';
import { ANNOTATION_APPROVAL_REASONS } from './annotationApproval';

const SHOWN_AT = Date.UTC(2026, 11, 30, 18, 0, 0, 123);
const ANSWERED_AT = SHOWN_AT + 4_567;
const PERSON = { openidId: 'abcdefghij12', id: '65f0c0ffee0000000000beef' };
const SECRET_ARGUMENT = 'value-that-must-never-leave';
const HOOK_REASON = 'Cette commande contient un git push : il demande ton accord à chaque fois.';

function toolApprovalAction(
  requests: Array<{ name: string; tool_call_id: string; description?: string }>,
): Agents.PendingAction {
  return {
    actionId: 'action-1',
    streamId: 'stream-1',
    conversationId: 'convo-1',
    createdAt: SHOWN_AT,
    payload: {
      type: 'tool_approval',
      action_requests: requests.map((request) => ({
        ...request,
        arguments: { key: 'OTEL_EXPORTER_OTLP_HEADERS', value: SECRET_ARGUMENT },
      })),
      review_configs: requests.map((request) => ({
        tool_call_id: request.tool_call_id,
        allowed_decisions: ['approve', 'reject'],
      })),
    },
  } as unknown as Agents.PendingAction;
}

describe('a span for every answered approval card (fork snotra)', () => {
  const exporter = new tracing.InMemorySpanExporter();
  const provider = new tracing.BasicTracerProvider({
    spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
  });

  beforeAll(() => {
    trace.setGlobalTracerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    trace.disable();
  });

  beforeEach(() => {
    exporter.reset();
  });

  function cardSpans() {
    return exporter.getFinishedSpans().filter((span) => span.name === APPROVAL_CARD_SPAN);
  }

  it('records the tool, the source, the decision, the delay and the Logto sub of an accepted card', () => {
    recordApprovalCardOutcome({
      pendingAction: toolApprovalAction([
        {
          name: 'manage_env_mcp_coolify',
          tool_call_id: 'call-1',
          description: ANNOTATION_APPROVAL_REASONS.destructive,
        },
      ]),
      decisions: [{ tool_call_id: 'call-1', decision: 'approve' }],
      user: PERSON,
      answeredAt: ANSWERED_AT,
    });

    const spans = cardSpans();
    expect(spans).toHaveLength(1);
    const [span] = spans;
    expect(span.attributes).toMatchObject({
      'snotra.approval.kind': 'card',
      'gen_ai.tool.name': 'manage_env_mcp_coolify',
      'gen_ai.tool.call.id': 'call-1',
      'snotra.approval.reason_source': 'annotation',
      'snotra.approval.decision': 'accept',
      'snotra.approval.response_ms': 4_567,
      'snotra.approval.batch_size': 1,
      'user.id': 'abcdefghij12',
      'librechat.conversation.id': 'convo-1',
    });
    expect(span.attributes['snotra.approval.reason_fingerprint']).toMatch(/^[0-9a-f]{12}$/);
    expect(span.startTime[0] * 1000 + span.startTime[1] / 1e6).toBe(SHOWN_AT);
    expect(span.endTime[0] * 1000 + span.endTime[1] / 1e6).toBe(ANSWERED_AT);
  });

  it('records one span per card of a batch, each with its own decision', () => {
    recordApprovalCardOutcome({
      pendingAction: toolApprovalAction([
        { name: 'control_mcp_coolify', tool_call_id: 'call-1' },
        { name: 'bash_tool', tool_call_id: 'call-2', description: HOOK_REASON },
      ]),
      decisions: [
        { tool_call_id: 'call-1', decision: 'approve' },
        { tool_call_id: 'call-2', decision: 'reject' },
      ],
      user: PERSON,
      answeredAt: ANSWERED_AT,
    });

    const byCall = Object.fromEntries(
      cardSpans().map((span) => [span.attributes['gen_ai.tool.call.id'], span.attributes]),
    );
    expect(byCall['call-1']).toMatchObject({
      'snotra.approval.decision': 'accept',
      'snotra.approval.reason_source': 'unstated',
      'snotra.approval.batch_size': 2,
    });
    expect(byCall['call-2']).toMatchObject({
      'snotra.approval.decision': 'refuse',
      'snotra.approval.reason_source': 'hook',
      'snotra.approval.batch_size': 2,
    });
  });

  it('marks an ask_user_question answer as a question, not a card', () => {
    recordApprovalCardOutcome({
      pendingAction: {
        actionId: 'action-2',
        streamId: 'stream-1',
        conversationId: 'convo-1',
        createdAt: SHOWN_AT,
        payload: {
          type: 'ask_user_question',
          question: { question: 'Je construis cet agent ?' },
          tool_call_id: 'call-ask',
        },
      } as Agents.PendingAction,
      user: PERSON,
      answeredAt: ANSWERED_AT,
    });

    const [span] = cardSpans();
    expect(span.attributes).toMatchObject({
      'snotra.approval.kind': 'question',
      'gen_ai.tool.name': 'ask_user_question',
      'gen_ai.tool.call.id': 'call-ask',
      'snotra.approval.decision': 'answered',
      'snotra.approval.response_ms': 4_567,
    });
  });

  it("never writes the tool arguments, the reason text nor the person's LibreChat id into the span", () => {
    recordApprovalCardOutcome({
      pendingAction: toolApprovalAction([
        { name: 'bash_tool', tool_call_id: 'call-1', description: HOOK_REASON },
      ]),
      decisions: [{ tool_call_id: 'call-1', decision: 'approve' }],
      user: PERSON,
      answeredAt: ANSWERED_AT,
    });

    const written = JSON.stringify(cardSpans().map((span) => span.attributes));
    expect(written).not.toContain(SECRET_ARGUMENT);
    expect(written).not.toContain('OTEL_EXPORTER_OTLP_HEADERS');
    expect(written).not.toContain('git push');
    expect(written).not.toContain(PERSON.id);
  });

  it('writes unknown for a person without a Logto sub', () => {
    recordApprovalCardOutcome({
      pendingAction: toolApprovalAction([{ name: 'bash_tool', tool_call_id: 'call-1' }]),
      decisions: [{ tool_call_id: 'call-1', decision: 'approve' }],
      user: { id: PERSON.id },
      answeredAt: ANSWERED_AT,
    });

    expect(cardSpans()[0].attributes['user.id']).toBe('unknown');
  });

  it('leaves the resume alone when the pending action cannot be read', () => {
    expect(() =>
      recordApprovalCardOutcome({
        pendingAction: { payload: null } as unknown as Agents.PendingAction,
        user: PERSON,
        answeredAt: ANSWERED_AT,
      }),
    ).not.toThrow();
    expect(cardSpans()).toHaveLength(0);
  });
});
