import { randomUUID } from 'crypto';
import { runAsSystem } from '@librechat/data-schemas';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { AgentTriggerDeliveryMethods } from '@librechat/data-schemas';
import type { TShutdownResumeConfig } from 'librechat-data-provider';
import type { SerializableJobData } from '../../stream/interfaces/IJobStore';
import type { AgentTriggerDeliveryReceipt } from '../triggers/service';
import { getRemainingShutdownMs, registerShutdownTask } from '../../app/shutdown';
import { createAgentTriggerEnvelope } from '../triggers/envelope';
import { logShutdownResume } from './log';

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
/** Post-drain, right after the generation job manager's teardown (100): by then each cut
 * reply this process wrote is saved, and its generation is closed. */
export const SHUTDOWN_RESUME_RELEASE_PRIORITY = 90;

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
  enqueue: (
    envelope: unknown,
    options: { availableAt: Date },
  ) => Promise<Pick<AgentTriggerDeliveryReceipt, 'deliveryKey'>>;
  now?: () => number;
  /** Time left before the forced exit, `null` outside a shutdown. */
  getRemainingShutdownMs?: () => number | null;
  /** Makes queued deliveries claimable now. Absent, the resumes wait for the margin after the
   * forced exit. */
  expedite?: AgentTriggerDeliveryMethods['expediteAgentTriggerDeliveries'];
  /** Whether every generation this process owned at its teardown left a drain receipt: its
   * provider stopped and recorded its last write, so none can still write the reply its resume
   * reads. A generation cut before its provider started has none. */
  ownedJobsDrained?: () => boolean;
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
 * The two shutdown tasks of the resume. `deposit` queues one `shutdown-resume` continue
 * delivery per generation this process still owns, held until after the forced exit; whether
 * the resume runs is decided later, by its adapter. `release`, after the teardown, makes those
 * deliveries claimable at once when every owned generation drained, so the next instance does not
 * wait for the forced exit of an instance that is already done. Neither throws nor blocks the
 * shutdown on a failed write: they log and go on.
 */
export function createShutdownResumeTasks(deps: ShutdownResumeDepositDeps): {
  deposit: () => Promise<void>;
  release: () => Promise<void>;
} {
  const now = deps.now ?? Date.now;
  const remainingMs = deps.getRemainingShutdownMs ?? getRemainingShutdownMs;
  const deliveryKeys: string[] = [];

  const deposit = async () => {
    const config = deps.getConfig();
    if (config == null || config.enabled === false) {
      return;
    }
    const cutAt = now();
    const remaining = remainingMs();
    const availableAt = new Date(cutAt + (remaining ?? 0) + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS);
    const queued = queueAll(cutAt, availableAt);
    if (remaining == null) {
      return queued;
    }
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(
        () => resolve('deadline'),
        Math.max(0, remaining - SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS),
      );
    });
    try {
      if ((await Promise.race([queued, deadline])) === 'deadline') {
        logShutdownResume({ event: 'deposit-stopped', reason: 'FORCED_EXIT_NEAR' });
      }
    } finally {
      clearTimeout(timer);
    }
  };

  async function queueAll(cutAt: number, availableAt: Date): Promise<void> {
    let jobs: ShutdownResumeOwnedJob[];
    try {
      jobs = await deps.listOwnedActiveJobs();
    } catch {
      logShutdownResume({ event: 'deposit-stopped', reason: 'LIST_FAILED' });
      return;
    }
    const counts = { queued: 0, skipped: 0, failed: 0 };
    await Promise.all(
      jobs.map(async (job) => {
        if (job.conversationId) {
          logShutdownResume({ event: 'conversation-cut', conversationId: job.conversationId });
        }
        const envelope = buildEnvelope(job, cutAt);
        if (envelope == null) {
          counts.skipped += 1;
          return;
        }
        try {
          const receipt = await deps.enqueue(envelope, { availableAt });
          counts.queued += 1;
          deliveryKeys.push(receipt.deliveryKey);
        } catch {
          counts.failed += 1;
        }
      }),
    );
    logShutdownResume({ event: 'deposited', ...counts });
  }

  const release = async () => {
    const { expedite, ownedJobsDrained } = deps;
    if (deliveryKeys.length === 0 || expedite == null || ownedJobsDrained == null) {
      return;
    }
    if (!ownedJobsDrained()) {
      logShutdownResume({ event: 'held', reason: 'GENERATIONS_NOT_DRAINED' });
      return;
    }
    try {
      const result = await runAsSystem(() =>
        expedite({
          deliveryKeys: [...deliveryKeys],
          sourceIds: [SHUTDOWN_RESUME_SOURCE],
          now: new Date(now()),
        }),
      );
      logShutdownResume({ event: 'released', released: result.expedited });
    } catch {
      logShutdownResume({ event: 'held', reason: 'RELEASE_FAILED' });
    }
  };

  return { deposit, release };
}

/** The deposit task alone, as the shutdown runs it before the generations stop. */
export function createShutdownResumeDeposit(deps: ShutdownResumeDepositDeps): () => Promise<void> {
  return createShutdownResumeTasks(deps).deposit;
}

export function registerShutdownResumeDeposit(deps: ShutdownResumeDepositDeps): void {
  const { deposit, release } = createShutdownResumeTasks(deps);
  registerShutdownTask('shutdown resume deposit', deposit, {
    phase: 'pre-drain',
    priority: SHUTDOWN_RESUME_DEPOSIT_PRIORITY,
  });
  registerShutdownTask('shutdown resume release', release, {
    priority: SHUTDOWN_RESUME_RELEASE_PRIORITY,
  });
}
