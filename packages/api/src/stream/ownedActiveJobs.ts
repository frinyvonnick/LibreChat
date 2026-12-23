import type { IJobStore, SerializableJobData } from './interfaces/IJobStore';

/**
 * Fork (snotra): the generations this process still owns, running or paused on an approval
 * card, read from the store at their owned epoch. Read at the end of the shutdown grace, so a
 * reply cut by the restart can be resumed by the next instance. A pause releases the job from
 * `ownedJobs`; `pausedJobs` keeps it, and counts only while the card still waits: once resumed
 * on another instance, the job is that instance's.
 */
export async function listOwnedActiveJobs(
  ownedJobs: ReadonlyMap<string, number>,
  jobStore: Pick<IJobStore, 'getJob'>,
  pausedJobs: ReadonlyArray<[string, number]> = [],
): Promise<SerializableJobData[]> {
  const readAt = async (
    streamId: string,
    createdAt: number,
    statuses: ReadonlyArray<SerializableJobData['status']>,
  ) => {
    const job = await jobStore.getJob(streamId);
    return job?.createdAt === createdAt && statuses.includes(job.status) ? job : null;
  };
  const jobs = await Promise.all([
    ...[...ownedJobs].map(([streamId, createdAt]) =>
      readAt(streamId, createdAt, ['running', 'requires_action']),
    ),
    ...pausedJobs
      .filter(([streamId]) => !ownedJobs.has(streamId))
      .map(([streamId, createdAt]) => readAt(streamId, createdAt, ['requires_action'])),
  ]);
  return jobs.filter((job): job is SerializableJobData => job != null);
}
