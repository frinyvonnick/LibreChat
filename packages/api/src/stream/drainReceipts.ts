import type { SerializableJobData } from './interfaces/IJobStore';

type DrainReceiptCheck = (
  streamId: string,
  createdAt: number,
  providerExecutionId: string,
) => Promise<boolean>;

/**
 * Fork (snotra): whether every generation this process owned when its teardown began recorded
 * the drain of its provider execution. The receipt is written only once the provider stopped
 * and its last writes are done; a generation cut before its provider started, or whose drain
 * did not come within the settlement budget, has none and may still write a turn. Any doubt,
 * an unreadable list or receipt included, answers `false`.
 */
export async function haveDrainReceipts(
  jobs: ReadonlyArray<
    Pick<SerializableJobData, 'streamId' | 'createdAt' | 'providerExecutionId'>
  > | null,
  hasReceipt: DrainReceiptCheck,
): Promise<boolean> {
  if (jobs == null) {
    return false;
  }
  try {
    const receipts = await Promise.all(
      jobs.map((job) =>
        job.providerExecutionId
          ? hasReceipt(job.streamId, job.createdAt, job.providerExecutionId)
          : false,
      ),
    );
    return receipts.every(Boolean);
  } catch {
    return false;
  }
}
