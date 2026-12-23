import { randomUUID } from 'crypto';
import { logger } from '@librechat/data-schemas';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { TShutdownResumeConfig } from 'librechat-data-provider';
import type { SerializableJobData } from '../../stream/interfaces/IJobStore';
import { getRemainingShutdownMs, registerShutdownTask } from '../../app/shutdown';
import { createAgentTriggerEnvelope } from '../triggers/envelope';

/** Internal source of the durable trigger queue that resumes a reply cut by an update. */
export const SHUTDOWN_RESUME_SOURCE = 'shutdown-resume';
const EVENT_TYPE = 'shutdown.resume';
/** Pre-drain, after the generation grace (200) and before the tasks that close the
 * generations (`prepareForShutdown`, 100): every reply still running is still owned. */
export const SHUTDOWN_RESUME_DEPOSIT_PRIORITY = 150;
/** During a rolling update the next instance is already up, while the cut generation may run
 * on the stopping one until its forced exit. The resume becomes claimable this long after it. */
export const SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS = 15_000;
/** The deposit stops waiting for the queue this long before the forced exit, for the tasks
 * that follow it. */
export const SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS = 5_000;

export type ShutdownResumeOwnedJob = Pick<
  SerializableJobData,
  | 'streamId'
  | 'userId'
  | 'tenantId'
  | 'conversationId'
  | 'createdAt'
  | 'status'
  | 'agent_id'
  | 'responseMessageId'
  | 'userMessage'
>;

/** What the deposit records for the adapter that decides when the delivery runs. */
export type ShutdownResumePayload = {
  jobCreatedAt: number;
  /** The reply being written at the cut; absent when it had no id yet. */
  cutMessageId?: string;
  /** The person's message the cut reply answers. */
  userMessageId?: string;
};

export interface ShutdownResumeDepositDeps {
  getConfig: () => TShutdownResumeConfig | undefined;
  listOwnedActiveJobs: () => Promise<ShutdownResumeOwnedJob[]>;
  enqueue: (envelope: unknown, options: { availableAt: Date }) => Promise<unknown>;
  now?: () => number;
  /** Time left before the forced exit, `null` outside a shutdown. */
  getRemainingShutdownMs?: () => number | null;
}

export function shutdownResumeDeliveryId(conversationId: string, jobCreatedAt: number): string {
  return `${SHUTDOWN_RESUME_SOURCE}:${conversationId}:${jobCreatedAt}`;
}

function buildEnvelope(job: ShutdownResumeOwnedJob, cutAt: number) {
  const conversationId = job.conversationId;
  const agentId = job.agent_id;
  const userMessageId = job.userMessage?.messageId;
  const parentMessageId = job.responseMessageId ?? userMessageId;
  if (!conversationId || !agentId || !parentMessageId) {
    return null;
  }
  const deliveryId = shutdownResumeDeliveryId(conversationId, job.createdAt);
  const payload: ShutdownResumePayload = {
    jobCreatedAt: job.createdAt,
    ...(job.responseMessageId != null && { cutMessageId: job.responseMessageId }),
    ...(userMessageId != null && { userMessageId }),
  };
  return createAgentTriggerEnvelope({
    mode: 'continue',
    requestId: randomUUID(),
    deliveryId,
    receivedAt: cutAt,
    principal: { id: job.userId, ...(job.tenantId != null && { tenantId: job.tenantId }) },
    event: {
      id: deliveryId,
      type: EVENT_TYPE,
      occurredAt: cutAt,
      source: { id: SHUTDOWN_RESUME_SOURCE, type: 'internal' },
      payload,
    },
    target: { agentId, conversationId, parentMessageId },
    input: SHUTDOWN_RESUME_INPUT,
  });
}

/**
 * The shutdown task: queues one `shutdown-resume` continue delivery per generation this
 * process still owns. Whether the resume runs is decided later, by its adapter. Never throws
 * and never blocks the shutdown on a failed write: it logs and goes on.
 */
export function createShutdownResumeDeposit(deps: ShutdownResumeDepositDeps): () => Promise<void> {
  const now = deps.now ?? Date.now;
  const remainingMs = deps.getRemainingShutdownMs ?? getRemainingShutdownMs;
  return async () => {
    const config = deps.getConfig();
    if (config == null || config.enabled === false) {
      return;
    }
    const cutAt = now();
    const remaining = remainingMs();
    const availableAt = new Date(cutAt + (remaining ?? 0) + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS);
    const deposit = queueAll(cutAt, availableAt);
    if (remaining == null) {
      return deposit;
    }
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(
        () => resolve('deadline'),
        Math.max(0, remaining - SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS),
      );
    });
    try {
      if ((await Promise.race([deposit, deadline])) === 'deadline') {
        logger.warn('[shutdown-resume] The deposit stopped before the forced exit', {
          reserveMs: SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS,
        });
      }
    } finally {
      clearTimeout(timer);
    }
  };

  async function queueAll(cutAt: number, availableAt: Date): Promise<void> {
    let jobs: ShutdownResumeOwnedJob[];
    try {
      jobs = await deps.listOwnedActiveJobs();
    } catch (error) {
      logger.error('[shutdown-resume] The generations to resume could not be listed', error);
      return;
    }
    await Promise.all(
      jobs.map(async (job) => {
        const envelope = buildEnvelope(job, cutAt);
        if (envelope == null) {
          logger.warn('[shutdown-resume] A cut generation has no conversation, agent or message', {
            streamId: job.streamId,
          });
          return;
        }
        try {
          await deps.enqueue(envelope, { availableAt });
        } catch (error) {
          logger.error('[shutdown-resume] The resume could not be queued', {
            conversationId: job.conversationId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }
}

export function registerShutdownResumeDeposit(deps: ShutdownResumeDepositDeps): void {
  registerShutdownTask('shutdown resume deposit', createShutdownResumeDeposit(deps), {
    phase: 'pre-drain',
    priority: SHUTDOWN_RESUME_DEPOSIT_PRIORITY,
  });
}
