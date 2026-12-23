const {
  createShutdownResumeAdapter,
  registerShutdownResumeDeposit,
  GenerationJobManager,
} = require('@librechat/api');
const methods = require('~/models');

/**
 * Fork (snotra): a reply cut by an update restart is resumed by the next instance.
 * At shutdown, the old instance queues one `shutdown-resume` delivery per generation it
 * still owns; the delivery's adapter decides, when it runs, whether the resume turn opens.
 * Setting: `endpoints.agents.shutdownResume` of librechat.yaml; absent, nothing is resumed.
 */

let adapter;

/** Read when the delivery runs, on the instance that delivers it. Required here, not at
 * load: the config service would otherwise load with the trigger service. */
const readShutdownResumeSetting = async () => {
  const { getAppConfig } = require('~/server/services/Config');
  const appConfig = await getAppConfig({ baseOnly: true });
  return appConfig?.endpoints?.agents?.shutdownResume;
};

/** The `prepareContinue` adapter of the `shutdown-resume` source, built on first use. */
const prepareShutdownResume = (envelope, context) => {
  adapter ??= createShutdownResumeAdapter({
    methods,
    getGenerationJob: (conversationId) => GenerationJobManager.getJob(conversationId),
    getConfig: readShutdownResumeSetting,
  });
  return adapter(envelope, context);
};

/**
 * Registers the shutdown task that queues the resumes (pre-drain, after the generation grace).
 * @param {{ appConfig?: import('@librechat/data-schemas').AppConfig, enqueue: (envelope: unknown) => Promise<unknown> }} options
 */
const registerShutdownResume = ({ appConfig, enqueue }) =>
  registerShutdownResumeDeposit({
    getConfig: () => appConfig?.endpoints?.agents?.shutdownResume,
    listOwnedActiveJobs: () => GenerationJobManager.listOwnedActiveJobs(),
    enqueue,
  });

module.exports = { prepareShutdownResume, registerShutdownResume };
