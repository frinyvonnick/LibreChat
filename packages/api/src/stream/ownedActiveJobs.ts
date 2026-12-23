import type { IJobStore, SerializableJobData } from './interfaces/IJobStore';

/**
 * Fork (snotra): the generations this process still owns, running or paused on an approval
 * card, read from the store at their owned epoch. Read at the end of the shutdown grace, so a
 * reply cut by the restart can be resumed by the next instance.
 */
export async function listOwnedActiveJobs(
  ownedJobs: ReadonlyMap<string, number>,
  jobStore: Pick<IJobStore, 'getJob'>,
): Promise<SerializableJobData[]> {
  const jobs = await Promise.all(
    [...ownedJobs].map(async ([streamId, createdAt]) => {
      const job = await jobStore.getJob(streamId);
      return job?.createdAt === createdAt &&
        (job.status === 'running' || job.status === 'requires_action')
        ? job
        : null;
    }),
  );
  return jobs.filter((job): job is SerializableJobData => job != null);
}
