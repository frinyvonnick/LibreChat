import { randomUUID } from 'crypto';
import { logger } from '@librechat/data-schemas';
import {
  formatGoalRelaunchInput,
  isEphemeralAgentId,
  parseGoalCommand,
} from 'librechat-data-provider';
import type {
  AgentTriggerDeliveryMethods,
  AppConfig,
  ConversationGoalMethods,
  ConversationGoalStatus,
  ConversationGoalVerdict,
  IConversationGoal,
  MessageMethods,
} from '@librechat/data-schemas';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import type { GoalCompletion, GoalEvaluatorSettings } from './evaluator';
import type { AgentTriggerDispatchContext } from '../triggers/dispatch';
import type { AgentTriggerContinuePreparation } from '../triggers/host';
import type { AgentTriggerEnqueueOptions } from '../triggers/delivery';
import type { QueuedTurnPrecedenceMethods } from '../precedence';
import type { GoalTurnOutcome } from './rules';
import { buildGoalTranscript, createCustomEndpointGoalCompletion, evaluateGoal } from './evaluator';
import { BACKGROUND_TOOL_COMPLETION_SOURCE } from '../backgroundCompletionWakeup';
import { createAgentTriggerEnvelope } from '../triggers/envelope';
import { decideGoalByRules, readGoalTurnFacts } from './rules';
import { AgentTriggerExecutionError } from '../triggers/host';
import { getQueuedTurnDeferral } from '../precedence';

export const GOAL_CONTINUE_SOURCE = 'goal-continue';
const EVENT_TYPE = 'goal.relaunch';
const MESSAGE_SELECT = 'messageId parentMessageId isCreatedByUser text content createdAt';
/** The evaluator reads at most this many of the latest messages, cut further by
 * `transcriptMaxChars`; a long conversation is never loaded whole. */
const TRANSCRIPT_MESSAGE_LIMIT = 40;
/** Seconds before a relaunch that waits on a running or paused turn checks again. */
const PARENT_BUSY_RETRY_AFTER_SECONDS = '5';
/** Seconds before a relaunch that waits on a background command checks again;
 * such a command runs for minutes, its wake-up opens the next turn. */
const BACKGROUND_TOOL_RETRY_AFTER_SECONDS = '15';

/** Statuses a new turn of the person brings back to `active`. */
const RESUMABLE: ReadonlySet<ConversationGoalStatus> = new Set(['paused', 'waiting_for_human']);

/** `endpoints.agents.goal` once parsed, defaults filled. */
export interface ConversationGoalConfig {
  enabled?: boolean;
  evaluator: GoalEvaluatorSettings & { transcriptMaxChars: number };
  maxRelaunches: number;
  maxDurationMs: number;
  maxTurnsWithoutTool: number;
}

interface GenerationState {
  status?: unknown;
  metadata?: { idempotencyClientRequestId?: unknown; terminalPersistencePending?: unknown };
}

export interface ConversationGoalServiceDeps {
  methods: Pick<
    ConversationGoalMethods,
    'getConversationGoal' | 'startConversationGoal' | 'updateConversationGoal'
  > &
    Pick<MessageMethods, 'getMessages'> &
    Partial<Pick<AgentTriggerDeliveryMethods, 'listPendingAgentBackgroundToolCompletions'>> &
    QueuedTurnPrecedenceMethods;
  enqueue: (
    envelope: unknown,
    options?: AgentTriggerEnqueueOptions,
  ) => Promise<{ deliveryKey: string }>;
  getGenerationJob: (conversationId: string) => Promise<GenerationState | null>;
  /** Builds the evaluator call; the custom-endpoint call by default. */
  createCompletion?: (appConfig: AppConfig, evaluator: GoalEvaluatorSettings) => GoalCompletion;
  now?: () => number;
}

/** What a turn knows when it starts: its conversation and the person's text. */
export interface GoalTurnStart {
  appConfig?: AppConfig;
  userId: string;
  conversationId: string;
  agentId?: string;
  userText: unknown;
}

export interface GoalTurnEnd {
  appConfig?: AppConfig;
  userId: string;
  tenantId?: string;
  conversationId: string;
  agentId?: string;
  userText: unknown;
  responseMessageId: string;
  responseContent?: unknown;
  outcome: GoalTurnOutcome;
}

function goalConfig(appConfig?: AppConfig): ConversationGoalConfig | undefined {
  const config = (appConfig?.endpoints?.agents as { goal?: ConversationGoalConfig } | undefined)
    ?.goal;
  return config == null || config.enabled === false ? undefined : config;
}

function relaunchPayload(
  envelope: AgentContinueTriggerEnvelope,
): { relaunch: number; startedAt: number } | null {
  const payload = envelope.event.payload as { relaunch?: unknown; startedAt?: unknown } | null;
  const relaunch = payload?.relaunch;
  const startedAt = payload?.startedAt;
  if (
    typeof relaunch !== 'number' ||
    !Number.isInteger(relaunch) ||
    relaunch < 1 ||
    typeof startedAt !== 'number'
  ) {
    return null;
  }
  return { relaunch, startedAt };
}

function isParentActive(job: GenerationState | null): boolean {
  return (
    job?.status === 'running' ||
    job?.status === 'requires_action' ||
    job?.metadata?.terminalPersistencePending === true
  );
}

function definite(
  message: string,
  options: { code: string; retryable: boolean; status?: number },
): AgentTriggerExecutionError {
  return new AgentTriggerExecutionError(message, {
    mode: 'continue',
    certainty: 'definite',
    ...options,
  });
}

export interface ConversationGoalService {
  handleTurnStart(turn: GoalTurnStart): Promise<IConversationGoal | null>;
  handleTurnEnd(turn: GoalTurnEnd): Promise<IConversationGoal | null>;
  prepareContinue(
    envelope: AgentContinueTriggerEnvelope,
    context: AgentTriggerDispatchContext,
  ): Promise<AgentTriggerContinuePreparation | undefined>;
  getGoal(userId: string, conversationId: string): Promise<IConversationGoal | null>;
  clearGoal(userId: string, conversationId: string): Promise<IConversationGoal | null>;
}

/**
 * `/goal` for agent conversations. After each turn, `handleTurnEnd` judges the
 * goal (rules first, then the evaluator model) and, while it is not met, queues
 * a durable `continue` delivery that opens the next turn. `prepareContinue` is
 * that delivery's adapter: it waits for the turn and any open approval card,
 * and drops a relaunch the goal no longer wants.
 */
export function createConversationGoalService(
  deps: ConversationGoalServiceDeps,
): ConversationGoalService {
  const { methods } = deps;
  const now = deps.now ?? Date.now;
  const createCompletion =
    deps.createCompletion ??
    ((appConfig: AppConfig, evaluator: GoalEvaluatorSettings) =>
      createCustomEndpointGoalCompletion({ appConfig, evaluator }));

  const settle = (
    turn: GoalTurnEnd,
    goal: IConversationGoal,
    status: ConversationGoalStatus,
    verdict: ConversationGoalVerdict,
    reason: string,
    turnsWithoutTool: number,
  ) =>
    methods.updateConversationGoal(
      turn.userId,
      turn.conversationId,
      {
        status,
        pendingRelaunch: null,
        turnsWithoutTool,
        lastVerdict: { verdict, reason, at: new Date(now()) },
      },
      { status: 'active', relaunches: goal.relaunches },
    );

  function startGoal(turn: GoalTurnStart, config: ConversationGoalConfig, condition: string) {
    return methods.startConversationGoal({
      user: turn.userId,
      conversationId: turn.conversationId,
      agentId: turn.agentId,
      condition,
      startedAt: new Date(now()),
      budget: {
        maxRelaunches: config.maxRelaunches,
        maxDurationMs: config.maxDurationMs,
        maxTurnsWithoutTool: config.maxTurnsWithoutTool,
      },
    });
  }

  /** `/goal <condition>` is recorded as soon as its turn starts, so the chip and
   * `/goal` show it during that first turn. Never throws: the turn's end starts
   * the goal anyway. */
  async function handleTurnStart(turn: GoalTurnStart): Promise<IConversationGoal | null> {
    const config = goalConfig(turn.appConfig);
    const command = parseGoalCommand(turn.userText);
    if (config == null || command?.kind !== 'set') {
      return null;
    }
    try {
      return await startGoal(turn, config, command.condition);
    } catch (error) {
      logger.error('[goal] The goal could not be recorded at the start of its turn', error);
      return null;
    }
  }

  async function readActiveGoal(
    turn: GoalTurnEnd,
    config: ConversationGoalConfig,
  ): Promise<IConversationGoal | null> {
    const command = parseGoalCommand(turn.userText);
    if (command?.kind === 'set') {
      /** The same goal, recorded at the start of this turn and never judged since. */
      const started = await methods.getConversationGoal(turn.userId, turn.conversationId);
      if (
        started?.status === 'active' &&
        started.condition === command.condition &&
        started.relaunches === 0 &&
        started.lastVerdict == null
      ) {
        return started;
      }
      /** Cleared during this, its first turn: a new send of `/goal` starts it
       * again at its own turn start, so this one stays cleared. */
      if (
        started?.status === 'cleared' &&
        started.condition === command.condition &&
        started.relaunches === 0
      ) {
        return null;
      }
      return startGoal(turn, config, command.condition);
    }
    if (command?.kind === 'clear') {
      await clearGoal(turn.userId, turn.conversationId);
      return null;
    }
    const goal = await methods.getConversationGoal(turn.userId, turn.conversationId);
    if (goal == null) {
      return null;
    }
    if (goal.status === 'active') {
      return goal;
    }
    if (!RESUMABLE.has(goal.status)) {
      return null;
    }
    return methods.updateConversationGoal(
      turn.userId,
      turn.conversationId,
      { status: 'active', pendingRelaunch: null },
      { status: goal.status, relaunches: goal.relaunches },
    );
  }

  /** Never throws: a failure pauses the goal, so it cannot stay active with no relaunch queued. */
  async function handleTurnEnd(turn: GoalTurnEnd): Promise<IConversationGoal | null> {
    try {
      return await judgeTurn(turn);
    } catch (error) {
      logger.error('[goal] The turn could not be judged', error);
      try {
        return await methods.updateConversationGoal(
          turn.userId,
          turn.conversationId,
          {
            status: 'paused',
            pendingRelaunch: null,
            lastVerdict: {
              verdict: 'paused',
              reason: 'The turn could not be judged.',
              at: new Date(now()),
            },
          },
          { status: 'active' },
        );
      } catch (pauseError) {
        logger.error('[goal] The goal could not be paused', pauseError);
        return null;
      }
    }
  }

  async function judgeTurn(turn: GoalTurnEnd): Promise<IConversationGoal | null> {
    const config = goalConfig(turn.appConfig);
    if (config == null || turn.appConfig == null) {
      return null;
    }
    const goal = await readActiveGoal(turn, config);
    if (goal == null) {
      return null;
    }
    const facts = readGoalTurnFacts(turn.responseContent);
    const rules = decideGoalByRules(goal, { ...facts, outcome: turn.outcome }, now());
    if (rules.decided) {
      return settle(turn, goal, rules.status, rules.verdict, rules.reason, rules.turnsWithoutTool);
    }
    const agentId = turn.agentId ?? goal.agentId;
    if (agentId == null || agentId === '' || isEphemeralAgentId(agentId)) {
      return settle(
        turn,
        goal,
        'paused',
        'paused',
        'A goal needs a saved agent to relaunch.',
        rules.turnsWithoutTool,
      );
    }

    const latest = await methods.getMessages(
      { user: turn.userId, conversationId: turn.conversationId },
      MESSAGE_SELECT,
      { sort: { createdAt: -1, _id: -1 }, limit: TRANSCRIPT_MESSAGE_LIMIT },
    );
    const messages = [...latest].reverse();
    const evaluation = await evaluateGoal({
      condition: goal.condition,
      transcript: buildGoalTranscript(messages, config.evaluator.transcriptMaxChars),
      complete: createCompletion(turn.appConfig, config.evaluator),
    });
    if (evaluation.verdict !== 'not_yet') {
      const status: ConversationGoalStatus = evaluation.verdict;
      return settle(
        turn,
        goal,
        status,
        evaluation.verdict,
        evaluation.reason,
        rules.turnsWithoutTool,
      );
    }

    const relaunch = goal.relaunches + 1;
    const updated = await methods.updateConversationGoal(
      turn.userId,
      turn.conversationId,
      {
        relaunches: relaunch,
        pendingRelaunch: relaunch,
        turnsWithoutTool: rules.turnsWithoutTool,
        lastVerdict: { verdict: 'not_yet', reason: evaluation.reason, at: new Date(now()) },
      },
      { status: 'active', relaunches: goal.relaunches },
    );
    if (updated == null) {
      return null;
    }
    const startedAt = new Date(goal.startedAt).getTime();
    const deliveryId = `goal:${turn.conversationId}:${startedAt}:${relaunch}`;
    try {
      await deps.enqueue(
        createAgentTriggerEnvelope({
          mode: 'continue',
          requestId: randomUUID(),
          deliveryId,
          receivedAt: now(),
          principal: {
            id: turn.userId,
            ...(turn.tenantId == null ? {} : { tenantId: turn.tenantId }),
          },
          event: {
            id: deliveryId,
            type: EVENT_TYPE,
            occurredAt: now(),
            source: { id: GOAL_CONTINUE_SOURCE, type: 'internal' },
            payload: { relaunch, startedAt },
          },
          target: {
            agentId,
            conversationId: turn.conversationId,
            parentMessageId: turn.responseMessageId,
          },
          input: formatGoalRelaunchInput({
            relaunch,
            maxRelaunches: goal.budget.maxRelaunches,
            reason: evaluation.reason,
            condition: goal.condition,
            maxTurnsWithoutTool: goal.budget.maxTurnsWithoutTool,
          }),
        }),
      );
    } catch (error) {
      logger.error('[goal] The relaunch could not be queued', error);
      return methods.updateConversationGoal(
        turn.userId,
        turn.conversationId,
        {
          status: 'paused',
          pendingRelaunch: null,
          lastVerdict: {
            verdict: 'paused',
            reason: 'The relaunch could not be queued.',
            at: new Date(now()),
          },
        },
        { status: 'active', relaunches: relaunch },
      );
    }
    return updated;
  }

  /** A command the agent left running in the background wakes it on its own
   * reply when it ends, and that turn's end judges the goal: relaunching before
   * would only have the agent wait. A failed read is not proof of absence. */
  async function isBackgroundToolPending(userId: string, conversationId: string) {
    const list = methods.listPendingAgentBackgroundToolCompletions;
    if (list == null) {
      return false;
    }
    try {
      const pending = await list({
        user: userId,
        conversationId,
        sourceId: BACKGROUND_TOOL_COMPLETION_SOURCE,
      });
      return pending.completions.length > 0;
    } catch (error) {
      logger.warn('[goal] Background commands cannot be read; the relaunch waits', {
        conversationId,
        error: error instanceof Error ? error.message : String(error),
      });
      return true;
    }
  }

  async function prepareContinue(
    envelope: AgentContinueTriggerEnvelope,
    context: AgentTriggerDispatchContext,
  ): Promise<AgentTriggerContinuePreparation | undefined> {
    const payload = relaunchPayload(envelope);
    if (payload == null) {
      throw definite('The goal relaunch payload is invalid.', {
        code: 'INVALID_GOAL_RELAUNCH',
        retryable: false,
      });
    }
    const { userId } = envelope.principal;
    const { conversationId, parentMessageId } = envelope.target;
    const job = await deps.getGenerationJob(conversationId);
    if (
      isParentActive(job) &&
      job?.metadata?.idempotencyClientRequestId !== context.idempotencyKey
    ) {
      throw new AgentTriggerExecutionError('The goal waits for the current turn to settle.', {
        mode: 'continue',
        certainty: 'definite',
        code: 'PARENT_NOT_READY',
        retryable: true,
        status: 409,
        retryAfter: PARENT_BUSY_RETRY_AFTER_SECONDS,
        deferWithoutAttempt: true,
      });
    }
    if (await isBackgroundToolPending(userId, conversationId)) {
      throw new AgentTriggerExecutionError('The goal waits for a background command to finish.', {
        mode: 'continue',
        certainty: 'definite',
        code: 'BACKGROUND_TOOL_PENDING',
        retryable: true,
        status: 409,
        retryAfter: BACKGROUND_TOOL_RETRY_AFTER_SECONDS,
        deferWithoutAttempt: true,
      });
    }
    const queuedTurn = await getQueuedTurnDeferral(methods, envelope, now());
    if (queuedTurn != null) {
      throw queuedTurn;
    }
    const goal = await methods.getConversationGoal(userId, conversationId);
    if (
      goal == null ||
      goal.status !== 'active' ||
      goal.pendingRelaunch !== payload.relaunch ||
      new Date(goal.startedAt).getTime() !== payload.startedAt
    ) {
      return { status: 'settled' };
    }
    const [latest] = await methods.getMessages(
      { user: userId, conversationId },
      'messageId createdAt',
      { sort: { createdAt: -1, _id: -1 }, limit: 1 },
    );
    if (latest?.messageId !== parentMessageId) {
      // The person wrote since: their turn's end judges the goal again.
      await methods.updateConversationGoal(
        userId,
        conversationId,
        { pendingRelaunch: null },
        { pendingRelaunch: payload.relaunch },
      );
      return { status: 'settled' };
    }
    return {
      status: 'ready',
      input: envelope.input,
      parentMessageId,
      settleOnAdmission: async () => {
        await methods.updateConversationGoal(
          userId,
          conversationId,
          { pendingRelaunch: null },
          { pendingRelaunch: payload.relaunch },
        );
      },
    };
  }

  async function getGoal(
    userId: string,
    conversationId: string,
  ): Promise<IConversationGoal | null> {
    return methods.getConversationGoal(userId, conversationId);
  }

  async function clearGoal(
    userId: string,
    conversationId: string,
  ): Promise<IConversationGoal | null> {
    const goal = await methods.getConversationGoal(userId, conversationId);
    if (goal == null) {
      return null;
    }
    return methods.updateConversationGoal(userId, conversationId, {
      status: 'cleared',
      pendingRelaunch: null,
      lastVerdict: { verdict: 'paused', reason: 'The goal was cleared.', at: new Date(now()) },
    });
  }

  return { handleTurnStart, handleTurnEnd, prepareContinue, getGoal, clearGoal };
}
